import { Injectable, Logger, Optional } from '@nestjs/common';
import {
  ApiError,
  GoogleGenAI,
  type Content,
  type FunctionCall,
  type GenerateContentParameters,
  type GenerateContentResponse,
  type GenerateContentResponseUsageMetadata,
} from '@google/genai';
import { ToolNameSchema, type ToolFunctionDeclaration } from '@dapurjaga/shared';

import { ConfigService } from '../../../config/config.service.js';
import {
  LLM_ERROR_DETAIL_LIMIT,
  LlmError,
  type LlmContent,
  type LlmFunctionCall,
  type LlmPort,
  type LlmTurnRequest,
  type LlmTurnResult,
  type LlmUsage,
} from '../domain/llm-port.js';
import { MAX_TRANSPORT_RETRIES } from '../domain/limits.js';
import {
  describeTurnSequenceViolations,
  findTurnSequenceViolations,
} from '../domain/turn-sequence.js';

/**
 * Gemini behind `LlmPort` (T-32, AI_AGENT.md §6).
 *
 * Everything the SDK knows stops here. The orchestrator above never sees a
 * `GenerateContentResponse`, an `ApiError`, or a model name it did not ask
 * for — which is what lets the whole loop be tested against `ScriptedLlm`
 * with no network and no key.
 *
 * Three decisions worth stating:
 *
 *  - **Function calling is manual.** `automaticFunctionCalling.disable` is set,
 *    because the SDK calling tools for us would route around the registry — the
 *    one place arguments are validated and the phase is checked (BACKEND.md §5).
 *    An agent whose tools can run without that check has no security story.
 *  - **The response content is passed up verbatim.** It carries a thought
 *    signature inside its parts, and a conversation resumed with a signature
 *    rebuilt from text is rejected with a 400 (AI_AGENT.md §6).
 *  - **Retries, then the fallback model, then an error.** 429 and 5xx get two
 *    attempts each with exponential backoff; if the primary model is still
 *    refusing, the whole sequence runs once more against
 *    `GEMINI_FALLBACK_MODEL`. Only then does the run fail, and it fails with a
 *    reason that names which model gave up.
 */

/** First backoff, doubled per attempt. Short: a run has five minutes total. */
const BACKOFF_BASE_MS = 500;

/** Low but not zero: the plan should be stable, the wording need not be. */
const TEMPERATURE = 0.2;

type Sleep = (ms: number) => Promise<void>;

@Injectable()
export class GeminiLlmAdapter implements LlmPort {
  private readonly logger = new Logger(GeminiLlmAdapter.name);
  private client: GoogleGenAI | null = null;

  public constructor(
    private readonly config: ConfigService,
    /**
     * Injected so the retry test does not actually wait two seconds.
     *
     * `@Optional()`: a default value does not keep the parameter out of the
     * decorator's metadata, and Nest would refuse to resolve a `Function`.
     */
    @Optional() private readonly sleep: Sleep = defaultSleep,
  ) {}

  public async generate(request: LlmTurnRequest): Promise<LlmTurnResult> {
    const { GEMINI_MODEL, GEMINI_FALLBACK_MODEL } = this.config.env;

    try {
      return await this.generateWithModel(GEMINI_MODEL, request);
    } catch (error) {
      if (!(error instanceof LlmError) || !error.retryable) {
        throw error;
      }
      // The primary model is rate limited or down. The fallback is a smaller
      // model on a different quota, so it is worth one full sequence of its
      // own before the run is declared failed (AI_AGENT.md §6).
      this.logger.warn(
        `Model ${GEMINI_MODEL} menyerah (${error.code}); mencoba model cadangan ${GEMINI_FALLBACK_MODEL}.`,
      );
      return this.generateWithModel(GEMINI_FALLBACK_MODEL, request);
    }
  }

  /** One model, with its own retries. Throws `LlmError` and nothing else. */
  private async generateWithModel(model: string, request: LlmTurnRequest): Promise<LlmTurnResult> {
    let lastError: LlmError | null = null;

    for (let attempt = 0; attempt <= MAX_TRANSPORT_RETRIES; attempt += 1) {
      if (attempt > 0) {
        await this.sleep(BACKOFF_BASE_MS * 2 ** (attempt - 1));
      }
      try {
        return await this.callOnce(model, request);
      } catch (error) {
        const failure = toLlmError(error, model);
        if (!failure.retryable) {
          throw failure;
        }
        lastError = failure;
      }
    }

    throw (
      lastError ??
      new LlmError('SERVER_ERROR', `Model ${model} tidak menjawab setelah beberapa percobaan.`, {
        model,
      })
    );
  }

  /**
   * The one call to the SDK, on its own so a test can replace it.
   *
   * `protected` rather than a fourth constructor parameter: the retry ladder
   * and the fallback are the parts of this class worth testing, and they are
   * only reachable by making the network fail on demand. A subclass in the
   * spec overrides this; nothing in production does.
   */
  protected async send(params: GenerateContentParameters): Promise<GenerateContentResponse> {
    return this.ensureClient().models.generateContent(params);
  }

  private async callOnce(model: string, request: LlmTurnRequest): Promise<LlmTurnResult> {
    // Checked here, before the network, because the API's answer to a
    // malformed conversation is a bare `400` that names neither the turn nor
    // the rule. The first live run spent two minutes planning and then failed
    // with `INVALID_REQUEST` and nothing else; this turns that into a sentence
    // saying which turn was wrong and why, without spending a request on it
    // (KAN-21).
    const broken = findTurnSequenceViolations(request.contents);
    if (broken.length > 0) {
      throw new LlmError(
        'INVALID_REQUEST',
        `Percakapan untuk model ${model} tidak memenuhi aturan giliran Gemini, jadi tidak dikirim.`,
        { model, detail: describeTurnSequenceViolations(broken) },
      );
    }

    const response = await this.send({
      model,
      contents: request.contents as unknown as Content[],
      config: {
        systemInstruction: request.systemInstruction,
        temperature: TEMPERATURE,
        // Manual function calling: the SDK must not run a tool for us.
        automaticFunctionCalling: { disable: true },
        tools: [{ functionDeclarations: toFunctionDeclarations(request.tools) }],
      },
    });

    const candidate = response.candidates?.[0];
    const content = candidate?.content;
    if (content === undefined) {
      throw new LlmError('SERVER_ERROR', `Model ${model} menjawab tanpa isi.`, { model });
    }

    return {
      content: toLlmContent(content),
      text: readText(content),
      functionCalls: readFunctionCalls(response.functionCalls ?? []),
      model: response.modelVersion ?? model,
      usage: readUsage(response.usageMetadata),
    };
  }

  /**
   * The client, built on first use.
   *
   * Lazily, so that an API process with `AGENT_MODE=live` and no key still
   * boots and still serves `/health`: the failure belongs to the run that asked
   * for a model, not to the container (INFRA.md §1).
   */
  private ensureClient(): GoogleGenAI {
    if (this.client !== null) {
      return this.client;
    }
    const apiKey = this.config.env.GEMINI_API_KEY;
    if (apiKey === undefined) {
      throw new LlmError(
        'NOT_CONFIGURED',
        'GEMINI_API_KEY belum diisi, jadi run live tidak bisa dijalankan.',
      );
    }
    this.client = new GoogleGenAI({ apiKey });
    return this.client;
  }
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** The SDK's declaration shape, from ours. */
function toFunctionDeclarations(
  tools: readonly ToolFunctionDeclaration[],
): { name: string; description: string; parametersJsonSchema: unknown }[] {
  // `parametersJsonSchema` rather than `parameters`: ours comes straight from
  // `z.toJSONSchema()`, and the SDK's `parameters` field is its own Schema
  // type, which would mean translating a JSON schema into another JSON schema.
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    parametersJsonSchema: tool.parameters,
  }));
}

/** The response content, unchanged but typed as the port describes it. */
function toLlmContent(content: Content): LlmContent {
  return {
    role: content.role === 'model' ? 'model' : 'user',
    parts: content.parts ?? [],
  };
}

function readText(content: Content): string | null {
  const text = (content.parts ?? [])
    .map((part) => (typeof part.text === 'string' ? part.text : ''))
    .join('')
    .trim();
  return text === '' ? null : text;
}

/**
 * The function calls, dropping any whose name is not a tool we declare.
 *
 * A model that invents a tool name gets told so as an observation by the
 * orchestrator; what it must not do is reach a handler. Filtering here keeps
 * `LlmFunctionCall.name` a real `ToolName`, so nothing downstream has to carry
 * "might not exist" through its types.
 */
function readFunctionCalls(calls: readonly FunctionCall[]): LlmFunctionCall[] {
  return calls.flatMap((call) => {
    const name = ToolNameSchema.safeParse(call.name);
    if (!name.success) {
      return [];
    }
    return [{ name: name.data, args: call.args ?? {}, planStepId: null }];
  });
}

function readUsage(metadata: GenerateContentResponseUsageMetadata | undefined): LlmUsage | null {
  if (metadata === undefined) {
    return null;
  }
  return {
    promptTokens: metadata.promptTokenCount ?? null,
    responseTokens: metadata.candidatesTokenCount ?? null,
    totalTokens: metadata.totalTokenCount ?? null,
  };
}

/**
 * The provider's own sentence, cut to length.
 *
 * Only `error.message`: the API's description of what it refused. The request
 * is not echoed and the key is never in it — an `ApiError` message names the
 * field that was wrong, not the payload that carried it (SECURITY.md §3.7).
 */
function readDetail(error: ApiError): string | null {
  const message = error.message.trim();
  if (message === '') {
    return null;
  }
  return message.length <= LLM_ERROR_DETAIL_LIMIT
    ? message
    : `${message.slice(0, LLM_ERROR_DETAIL_LIMIT)}…`;
}

/**
 * Maps whatever the SDK threw onto the port's four codes.
 *
 * Status first, message never: matching on the text of an error is how a
 * library's next patch release silently turns a retryable failure into a fatal
 * one.
 */
function toLlmError(error: unknown, model: string): LlmError {
  if (error instanceof LlmError) {
    return error;
  }
  if (error instanceof ApiError) {
    const detail = readDetail(error);
    if (error.status === 429) {
      return new LlmError('RATE_LIMITED', `Model ${model} membatasi laju permintaan.`, {
        model,
        detail,
      });
    }
    if (error.status >= 500) {
      return new LlmError('SERVER_ERROR', `Model ${model} mengembalikan ${String(error.status)}.`, {
        model,
        detail,
      });
    }
    return new LlmError(
      'INVALID_REQUEST',
      `Permintaan ke model ${model} ditolak (${String(error.status)}).`,
      { model, detail },
    );
  }
  // A transport failure — DNS, a reset socket — has no status and is worth one
  // more try.
  return new LlmError('SERVER_ERROR', `Panggilan ke model ${model} gagal.`, { model });
}
