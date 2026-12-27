import { Injectable, Logger, Optional } from '@nestjs/common';
import {
  ApiError,
  GoogleGenAI,
  ThinkingLevel,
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
  describeQuotaGiveUp,
  MAX_QUOTA_WAITS_PER_TURN,
  quotaWaitMs,
  readQuotaLimit,
  type QuotaLimit,
} from '../domain/quota.js';
import { estimateRequestTokens } from '../domain/token-estimate.js';
import { TokenWindow } from '../domain/token-window.js';
import {
  describeTurnSequenceViolations,
  findTurnSequenceViolations,
} from '../domain/turn-sequence.js';

import { describeEmptyAnswer, describeGeminiFailure, isAbort } from './gemini-failure.js';

/**
 * Gemini behind `LlmPort` (T-32, AI_AGENT.md §6).
 *
 * Everything the SDK knows stops here. The orchestrator above never sees a
 * `GenerateContentResponse`, an `ApiError`, or a model name it did not ask
 * for — which is what lets the whole loop be tested against `ScriptedLlm`
 * with no network and no key.
 *
 * The decisions worth stating:
 *
 *  - **Function calling is manual.** `automaticFunctionCalling.disable` is set,
 *    because the SDK calling tools for us would route around the registry — the
 *    one place arguments are validated and the phase is checked (BACKEND.md §5).
 *    An agent whose tools can run without that check has no security story.
 *  - **The response content is passed up verbatim.** It carries a thought
 *    signature inside its parts, and a conversation resumed with a signature
 *    rebuilt from text is rejected with a 400 (AI_AGENT.md §6).
 *  - **A minute's tokens are budgeted before they are sent.** A turn that would
 *    take a model over `GEMINI_INPUT_TPM_BUDGET` waits for room first. The
 *    window is the one thing this adapter remembers, because the quota belongs
 *    to the project and every run spends the same one (KAN-24). Requests are
 *    counted the same way, against `GEMINI_RPM_BUDGET`: Google counts a refused
 *    request towards the day's quota too, so asking early costs a real turn.
 *  - **A per-minute 429 is waited out, three times a turn at most.** The primary
 *    gets one of those: the fallback has a quota of its own, and asking it
 *    beats waiting a second minute (KAN-43, KAN-24).
 *  - **One failure, then the fallback for the rest of the run.** Any other 429
 *    or a 5xx from the primary is not retried there: `GEMINI_FALLBACK_MODEL` is
 *    asked at once, with two retries and exponential backoff of its own, and the result
 *    says so. The run then asks for the fallback itself (`useFallback`), because
 *    this adapter is shared by every run and must not remember one (KAN-28).
 *  - **Every call has a deadline, and the run's clock outranks it.** A turn
 *    that never came back could not be stopped: the run's five-minute limit is
 *    checked between turns, so one slow call overran it with nobody able to
 *    interrupt. Now each attempt gets the smaller of `GEMINI_TIMEOUT_MS` and
 *    what is left of the run, is abandoned when it expires, and counts as a
 *    `SERVER_ERROR` — which the ladder above already answers by trying the
 *    fallback, and the fallback answered the live run's dead turn in one
 *    second (KAN-21).
 */

/** First backoff, doubled per attempt. Short: a run has five minutes total. */
const BACKOFF_BASE_MS = 500;

/** Low but not zero: the plan should be stable, the wording need not be. */
const TEMPERATURE = 0.2;

/**
 * The env value as the SDK spells it.
 *
 * `thinkingLevel` rather than `thinkingBudget`: both exist on `ThinkingConfig`
 * in `@google/genai` 3.11.1, and a level is what the gemini-3 family takes.
 * A budget in tokens is model-dependent — "the default values and allowed
 * ranges are model dependent", says the SDK — so a number that suits
 * `gemini-3.8-flash` could be rejected outright by the fallback model, and this
 * adapter sends the same config to both.
 */
const THINKING_LEVELS: Record<string, ThinkingLevel> = {
  minimal: ThinkingLevel.MINIMAL,
  low: ThinkingLevel.LOW,
  medium: ThinkingLevel.MEDIUM,
  high: ThinkingLevel.HIGH,
  xhigh: ThinkingLevel.XHIGH,
};

type Sleep = (ms: number) => Promise<void>;

/** What one turn has left, and what it has already spent waiting for a quota. */
interface TurnClock {
  /** When the run is out of time, in epoch milliseconds. */
  readonly deadline: number;
  /** Every wait for a quota: for room before a request, or after a 429. */
  waitCount: number;
  waitedMs: number;
  /** The waits a 429 asked for, which are the ones that are limited. */
  refusalWaits: number;
}

/** How far one model may be pressed within a turn. */
interface Ladder {
  turn: TurnClock;
  maxRetries: number;
  /** Counted over the whole turn, so the fallback gets what the primary left. */
  maxQuotaWaits: number;
}

/** A primary with a fallback behind it is waited for once. */
const PRIMARY_LADDER = { maxRetries: 0, maxQuotaWaits: 1 } as const;
const LAST_MODEL_LADDER = {
  maxRetries: MAX_TRANSPORT_RETRIES,
  maxQuotaWaits: MAX_QUOTA_WAITS_PER_TURN,
} as const;

@Injectable()
export class GeminiLlmAdapter implements LlmPort {
  private readonly logger = new Logger(GeminiLlmAdapter.name);
  private client: GoogleGenAI | null = null;
  /** Per model, because the quota is. */
  private readonly windows = new Map<string, TokenWindow>();

  public constructor(
    private readonly config: ConfigService,
    /**
     * Injected so the retry test does not actually wait two seconds.
     *
     * `@Optional()`: a default value does not keep the parameter out of the
     * decorator's metadata, and Nest would refuse to resolve a `Function`.
     */
    @Optional() private readonly sleep: Sleep = defaultSleep,
    /** Epoch milliseconds, moved by the test's own `sleep`. */
    @Optional() private readonly now: () => number = Date.now,
  ) {
    if (this.hasNoFallback()) {
      this.logger.warn(
        `GEMINI_FALLBACK_MODEL (${config.env.GEMINI_FALLBACK_MODEL}): model cadangan sama dengan model utama, fallback tidak berguna.`,
      );
    }
  }

  public async generate(request: LlmTurnRequest): Promise<LlmTurnResult> {
    const { GEMINI_MODEL, GEMINI_FALLBACK_MODEL } = this.config.env;
    // One deadline for the whole turn, fixed before the first attempt, so that
    // retries and the fallback spend the run's remaining time rather than each
    // getting a fresh allowance of it.
    const turn: TurnClock = {
      deadline: this.deadlineFor(request),
      waitCount: 0,
      waitedMs: 0,
      refusalWaits: 0,
    };

    if (this.hasNoFallback()) {
      // One model under two names. It gets the retries the fallback would have
      // had, and then the run fails with that model's own reason.
      return this.ask(GEMINI_MODEL, request, { turn, ...LAST_MODEL_LADDER });
    }
    if (request.useFallback !== true) {
      try {
        return await this.ask(GEMINI_MODEL, request, { turn, ...PRIMARY_LADDER });
      } catch (error) {
        if (!(error instanceof LlmError) || !error.retryable) {
          throw error;
        }
        // The primary model is rate limited or down. The fallback is a smaller
        // model on a different quota, so it is worth one full sequence of its
        // own before the run is declared failed (AI_AGENT.md §6). Logged here
        // and only here, so once per run: later turns no longer come this way.
        this.logger.warn(
          `Model ${GEMINI_MODEL} gagal (${error.code}); sisa run memakai model cadangan ${GEMINI_FALLBACK_MODEL}.`,
        );
      }
    }
    const result = await this.ask(GEMINI_FALLBACK_MODEL, request, { turn, ...LAST_MODEL_LADDER });
    return { ...result, usedFallback: true };
  }

  /** Whether the two env values name one model, which makes a switch a retry. */
  private hasNoFallback(): boolean {
    return this.config.env.GEMINI_MODEL === this.config.env.GEMINI_FALLBACK_MODEL;
  }

  private async ask(
    model: string,
    request: LlmTurnRequest,
    ladder: Ladder,
  ): Promise<LlmTurnResult> {
    const result = await this.generateWithModel(model, request, ladder);
    return { ...result, usedFallback: false, quotaWaitMs: ladder.turn.waitedMs };
  }

  /**
   * When the *run* is out of time, in epoch milliseconds.
   *
   * The run's ceiling, not the per-call cap: those are two different limits and
   * conflating them would defeat the point of the fallback. A single call is
   * capped at `GEMINI_TIMEOUT_MS`, so a model that has gone quiet is abandoned
   * and a different model gets asked; the run's remaining time is what stops
   * the ladder from asking for ever. With no budget given, only the per-call
   * cap applies (KAN-21 decisions 2 and 3).
   */
  private deadlineFor(request: LlmTurnRequest): number {
    if (request.budgetMs === null) {
      return Number.POSITIVE_INFINITY;
    }
    return this.now() + Math.max(0, request.budgetMs);
  }

  /**
   * One model, with its own retries. Throws `LlmError` and nothing else.
   *
   * A 429 that names its quota is handled apart from the backoff: the quota is
   * waited out if it refills within the run, and otherwise the model is given
   * up at once. Backing off half a second from an empty quota only asks the
   * same question again (KAN-43 decision 3).
   */
  private async generateWithModel(
    model: string,
    request: LlmTurnRequest,
    ladder: Ladder,
  ): Promise<LlmTurnResult> {
    const { turn, maxRetries } = ladder;
    const estimate = estimateRequestTokens(request);
    const window = this.windowOf(model);
    let lastError: LlmError | null = null;
    let retries = 0;

    for (;;) {
      await this.waitForRoom(model, estimate, turn);
      // Checked before every attempt, including the first: a run with no time
      // left must not spend another call finding that out, and a retry ladder
      // that ignores the run's clock is a ladder that walks straight past it.
      const remaining = turn.deadline - this.now();
      if (remaining <= 0) {
        throw (
          lastError ??
          new LlmError('SERVER_ERROR', `Waktu habis sebelum model ${model} menjawab.`, { model })
        );
      }
      const startedAt = this.now();
      const spend = window.add(estimate, startedAt);
      // The smaller of the two limits. Usually the per-call cap; the run's
      // remaining time only in the last seconds of a run, which is exactly
      // when waiting 45 more would be pointless.
      const timeoutMs = Math.min(this.perCallTimeoutMs(), remaining);
      try {
        const result = await this.callOnce(model, request, timeoutMs);
        // The live run's turns came in up to half again above the estimate, so
        // the window keeps the model's own count once there is one.
        spend.tokens = result.usage?.promptTokens ?? estimate;
        return result;
      } catch (error) {
        lastError = toLlmError(error, model);
        this.logFailure(lastError, describeCause(error, timeoutMs), startedAt);
      }
      if (lastError.code !== 'SERVER_ERROR') {
        // Refused, so nothing was read. An abandoned call may well have been.
        window.remove(spend);
      }
      if (!lastError.retryable) {
        throw lastError;
      }

      if (lastError.quota !== null) {
        await this.waitOutQuota(lastError, lastError.quota, { model, ladder });
        continue;
      }

      if (retries >= maxRetries) {
        throw lastError;
      }
      await this.sleep(BACKOFF_BASE_MS * 2 ** retries);
      retries += 1;
    }
  }

  /**
   * One line per failed call: which model, what kind of failure, how long.
   *
   * A timeout, a 503 and a reset socket share one code because the ladder treats
   * them alike, and look nothing alike to whoever has to fix them.
   */
  private logFailure(error: LlmError, cause: string | null, startedAt: number): void {
    if (cause !== null) {
      this.logger.warn(
        `Panggilan ke ${String(error.model)} gagal (${error.code}, ${cause}, setelah ${String(this.now() - startedAt)} ms).`,
      );
    }
  }

  private windowOf(model: string): TokenWindow {
    const window = this.windows.get(model) ?? new TokenWindow();
    this.windows.set(model, window);
    return window;
  }

  /**
   * Holds a request back until the minute has room for it (KAN-24).
   *
   * Asked again after every wait, because another run may have taken the room.
   * When the run would end first the request goes out anyway: the budget is
   * below the real quota, and a refusal costs less than a certain timeout.
   */
  private async waitForRoom(model: string, tokens: number, turn: TurnClock): Promise<void> {
    const { GEMINI_INPUT_TPM_BUDGET: budget, GEMINI_RPM_BUDGET: requests } = this.config.env;
    for (;;) {
      const now = this.now();
      const forTokens = this.windowOf(model).waitForRoomMs(tokens, budget, now);
      const forSlot = this.windowOf(model).waitForSlotMs(requests, now);
      const wait = Math.max(forTokens, forSlot);
      if (wait === 0 || wait >= turn.deadline - now) {
        return;
      }
      await this.pause(
        turn,
        wait,
        forSlot > forTokens
          ? `Anggaran ${String(requests)} permintaan per menit untuk model ${model} habis`
          : `Anggaran ${String(budget)} token per menit untuk model ${model} hampir habis`,
      );
    }
  }

  /** Waits after a 429 that named its quota, or throws when that is no use. */
  private async waitOutQuota(
    error: LlmError,
    quota: QuotaLimit,
    { model, ladder }: { model: string; ladder: Ladder },
  ): Promise<void> {
    const { turn, maxQuotaWaits } = ladder;
    const now = this.now();
    const waitsSpent = turn.refusalWaits >= maxQuotaWaits;
    const wait = waitsSpent
      ? null
      : quotaWaitMs(quota, {
          windowEmptyMs: this.windowOf(model).waitUntilEmptyMs(now),
          remainingMs: turn.deadline - now,
        });
    if (wait === null) {
      const tried = describeQuotaGiveUp({ ...turn, daily: quota.daily, waitsSpent });
      throw new LlmError(error.code, `${error.message} ${tried}`, error);
    }
    turn.refusalWaits += 1;
    await this.pause(turn, wait, `Kuota per menit model ${model} habis`);
  }

  private async pause(turn: TurnClock, ms: number, why: string): Promise<void> {
    this.logger.warn(`${why}; menunggu ${String(Math.ceil(ms / 1_000))} detik lalu melanjutkan.`);
    turn.waitCount += 1;
    turn.waitedMs += ms;
    await this.sleep(ms);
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

  private async callOnce(
    model: string,
    request: LlmTurnRequest,
    timeoutMs: number,
  ): Promise<LlmTurnResult> {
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
        // How long the model may think. Left unsaid, gemini-3 decides for
        // itself and decided on 163 seconds for one planning turn.
        thinkingConfig: { thinkingLevel: this.thinkingLevel() },
        // Client-side only: it stops this process waiting, and the SDK's own
        // note says the request carries on being billed at the service. That is
        // the right trade anyway — the point is to ask the fallback model
        // instead of letting the run die of old age.
        abortSignal: AbortSignal.timeout(timeoutMs),
      },
    });

    const candidate = response.candidates?.[0];
    const content = candidate?.content;
    if (content === undefined) {
      throw new LlmError('SERVER_ERROR', `Model ${model} menjawab tanpa isi.`, {
        model,
        detail: describeEmptyAnswer(candidate?.finishReason),
      });
    }

    return {
      content: toLlmContent(content),
      text: readText(content),
      functionCalls: readFunctionCalls(response.functionCalls ?? []),
      model: response.modelVersion ?? model,
      usage: readUsage(response.usageMetadata),
    };
  }

  /** How long one call may take, whatever the run has left. */
  private perCallTimeoutMs(): number {
    return this.config.env.GEMINI_TIMEOUT_MS;
  }

  /**
   * The configured level, as the SDK's enum.
   *
   * The env schema already restricts this to the five names, so the fallback
   * is unreachable; it is here because a `Record` lookup is typed as possibly
   * missing and a thrown error on a boot-time value would be worse than
   * thinking a little less.
   */
  private thinkingLevel(): ThinkingLevel {
    return THINKING_LEVELS[this.config.env.GEMINI_THINKING_LEVEL] ?? ThinkingLevel.LOW;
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

/** What to log about a failed call, or null when nothing was sent at all. */
function describeCause(error: unknown, timeoutMs: number): string | null {
  if (!(error instanceof LlmError)) {
    return describeGeminiFailure(error, timeoutMs);
  }
  return error.code === 'SERVER_ERROR' ? error.detail : null;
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
    thoughtTokens: metadata.thoughtsTokenCount ?? null,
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
        quota: readQuotaLimit(error.message),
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
  // An abandoned call: the deadline passed. Retryable on purpose — the ladder
  // above answers it by trying the fallback model, which is a different model
  // on a different quota and answered the live run's dead turn in one second.
  if (isAbort(error)) {
    return new LlmError('SERVER_ERROR', `Model ${model} tidak menjawab sebelum batas waktu.`, {
      model,
      detail: 'Panggilan dibatalkan oleh batas waktu (GEMINI_TIMEOUT_MS atau sisa waktu run).',
    });
  }
  // A transport failure — DNS, a reset socket — has no status and is worth one
  // more try.
  return new LlmError('SERVER_ERROR', `Panggilan ke model ${model} gagal.`, { model });
}
