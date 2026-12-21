import { describe, expect, it } from '@jest/globals';
import {
  ApiError,
  type GenerateContentParameters,
  type GenerateContentResponse,
} from '@google/genai';

import { ConfigService } from '../../../config/config.service.js';
import type { Env } from '../../../config/env.schema.js';
import { LLM_ERROR_DETAIL_LIMIT, LlmError, type LlmTurnRequest } from '../domain/llm-port.js';

import { GeminiLlmAdapter } from './gemini-llm.adapter.js';

/**
 * The retry ladder (AI_AGENT.md §6).
 *
 * No network and no key: the one call to the SDK is overridden, which is why it
 * is its own method. What is tested is the ladder — two retries per model, then
 * the fallback, then an error that names what gave up — because that is the
 * behaviour a demo depends on when Gemini rate limits mid-presentation.
 */

const REQUEST: LlmTurnRequest = {
  systemInstruction: 'Peran: agen pengadaan.',
  contents: [{ role: 'user', parts: [{ text: 'Susun rencana.' }] }],
  tools: [{ name: 'get_menu_plan', description: 'menu', parameters: { type: 'object' } }],
};

function envWith(overrides: Partial<Env> = {}): ConfigService {
  return new ConfigService({
    GEMINI_MODEL: 'model-utama',
    GEMINI_FALLBACK_MODEL: 'model-cadangan',
    GEMINI_API_KEY: 'kunci-palsu-untuk-test',
    AGENT_MODE: 'live',
    ...overrides,
  } as Env);
}

function answer(text: string, modelVersion = 'model-utama'): GenerateContentResponse {
  return {
    candidates: [{ content: { role: 'model', parts: [{ text }] } }],
    modelVersion,
    usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4, totalTokenCount: 14 },
    functionCalls: [],
  } as unknown as GenerateContentResponse;
}

/** An adapter whose SDK call is a script. Records which model was asked. */
class FakeGemini extends GeminiLlmAdapter {
  public readonly asked: string[] = [];
  public readonly slept: number[] = [];

  public constructor(
    config: ConfigService,
    private readonly script: (model: string, attempt: number) => GenerateContentResponse,
  ) {
    super(config, (ms) => {
      this.slept.push(ms);
      return Promise.resolve();
    });
  }

  protected override async send(
    params: GenerateContentParameters,
  ): Promise<GenerateContentResponse> {
    const model = params.model;
    const attempt = this.asked.filter((name) => name === model).length;
    this.asked.push(model);
    return Promise.resolve(this.script(model, attempt));
  }
}

function rateLimited(): never {
  throw new ApiError({ message: 'rate limited', status: 429 });
}

describe('GeminiLlmAdapter', () => {
  it('menjawab dari model utama kalau panggilan pertama berhasil', async () => {
    const adapter = new FakeGemini(envWith(), () => answer('{"steps":[]}'));

    const result = await adapter.generate(REQUEST);

    expect(result.text).toBe('{"steps":[]}');
    expect(result.model).toBe('model-utama');
    expect(result.usage?.totalTokens).toBe(14);
    expect(adapter.asked).toEqual(['model-utama']);
    expect(adapter.slept).toEqual([]);
  });

  it('mencoba ulang dua kali dengan backoff lalu berhasil', async () => {
    const adapter = new FakeGemini(envWith(), (_model, attempt) => {
      if (attempt < 2) {
        rateLimited();
      }
      return answer('berhasil di percobaan ketiga');
    });

    const result = await adapter.generate(REQUEST);

    expect(result.text).toBe('berhasil di percobaan ketiga');
    expect(adapter.asked).toEqual(['model-utama', 'model-utama', 'model-utama']);
    // Exponential, and short: a run has five minutes in total, so a ladder that
    // waited thirty seconds would spend the run on waiting.
    expect(adapter.slept).toEqual([500, 1_000]);
  });

  it('pindah ke model cadangan saat model utama terus 429', async () => {
    const adapter = new FakeGemini(envWith(), (model) => {
      if (model === 'model-utama') {
        rateLimited();
      }
      return answer('dijawab cadangan', 'model-cadangan');
    });

    const result = await adapter.generate(REQUEST);

    expect(result.model).toBe('model-cadangan');
    expect(adapter.asked.filter((name) => name === 'model-utama')).toHaveLength(3);
    expect(adapter.asked.filter((name) => name === 'model-cadangan')).toHaveLength(1);
  });

  it('gagal dengan alasan yang menyebut model cadangan kalau keduanya menolak', async () => {
    const adapter = new FakeGemini(envWith(), () => rateLimited());

    await expect(adapter.generate(REQUEST)).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      message: expect.stringContaining('model-cadangan') as unknown as string,
    });
    // Three attempts on each model and no more: six calls, then the run fails.
    expect(adapter.asked).toHaveLength(6);
  });

  it('tidak mencoba ulang error yang tidak bisa diperbaiki dengan mencoba ulang', async () => {
    const adapter = new FakeGemini(envWith(), () => {
      throw new ApiError({ message: 'bad request', status: 400 });
    });

    await expect(adapter.generate(REQUEST)).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    // A 400 is a request this adapter built wrongly — a rebuilt thought
    // signature, for instance. Retrying it just spends quota.
    expect(adapter.asked).toEqual(['model-utama']);
  });

  it('mencoba ulang 5xx seperti 429', async () => {
    const adapter = new FakeGemini(envWith(), (_model, attempt) => {
      if (attempt === 0) {
        throw new ApiError({ message: 'server error', status: 503 });
      }
      return answer('pulih');
    });

    await expect(adapter.generate(REQUEST)).resolves.toMatchObject({ text: 'pulih' });
  });

  it('menolak dengan jelas kalau GEMINI_API_KEY belum diisi', async () => {
    // The real adapter here, not the fake: the missing key is caught while
    // building the client, which is exactly the step a fake `send` skips. No
    // network is touched, because the refusal comes before the client exists.
    const adapter = new GeminiLlmAdapter(envWith({ GEMINI_API_KEY: undefined }));

    // The failure belongs to the run that asked for a model, not to the
    // container: a process with no key still boots and still serves /health.
    await expect(adapter.generate(REQUEST)).rejects.toMatchObject({
      code: 'NOT_CONFIGURED',
      message: expect.stringContaining('GEMINI_API_KEY') as unknown as string,
    });
  });

  it('membuang panggilan tool dengan nama yang tidak dideklarasikan', async () => {
    const adapter = new FakeGemini(
      envWith(),
      () =>
        ({
          candidates: [{ content: { role: 'model', parts: [] } }],
          modelVersion: 'model-utama',
          functionCalls: [
            { name: 'send_purchase_orders', args: {} },
            { name: 'get_menu_plan', args: { serviceDate: '2027-01-04' } },
          ],
        }) as unknown as GenerateContentResponse,
    );

    const result = await adapter.generate(REQUEST);

    // A model that invents a tool name must not reach a handler. Dropping it
    // here keeps `name` a real ToolName for everything downstream.
    expect(result.functionCalls.map((call) => call.name)).toEqual(['get_menu_plan']);
  });

  it('meneruskan content respons apa adanya', async () => {
    const content = {
      role: 'model',
      parts: [{ functionCall: { name: 'get_menu_plan', args: {} }, thoughtSignature: 'tanda' }],
    };
    const adapter = new FakeGemini(
      envWith(),
      () =>
        ({
          candidates: [{ content }],
          modelVersion: 'model-utama',
          functionCalls: [{ name: 'get_menu_plan', args: {} }],
        }) as unknown as GenerateContentResponse,
    );

    const result = await adapter.generate(REQUEST);

    // The thought signature survives. Rebuilding this object from text is what
    // Gemini answers with a 400 on the next turn.
    expect(result.content.parts).toStrictEqual(content.parts);
  });

  it('mematikan function calling otomatis dan memakai suhu rendah', async () => {
    // An array rather than a nullable variable: TypeScript narrows a variable
    // only assigned inside a method to `never` at the assertion below.
    const captured: GenerateContentParameters[] = [];
    class Capturing extends FakeGemini {
      protected override async send(
        params: GenerateContentParameters,
      ): Promise<GenerateContentResponse> {
        captured.push(params);
        return super.send(params);
      }
    }
    const adapter = new Capturing(envWith(), () => answer('halo'));

    await adapter.generate(REQUEST);

    // The SDK running a tool for us would route around the registry, the one
    // place arguments are validated and the phase is checked.
    expect(captured[0]?.config?.automaticFunctionCalling?.disable).toBe(true);
    expect(captured[0]?.config?.temperature).toBe(0.2);
    expect(captured[0]?.config?.systemInstruction).toBe(REQUEST.systemInstruction);
  });

  it('menyimpan pesan asli Gemini di detail, bukan membuangnya', async () => {
    // The first live run failed with a bare `INVALID_REQUEST` and the reason
    // for the 400 existed nowhere: not in the log, not on the step, not in the
    // event. The code is still what is matched on; this is what is read.
    const adapter = new FakeGemini(envWith(), () => {
      throw new ApiError({
        message:
          'Please ensure that function response turn comes immediately after a function call turn.',
        status: 400,
      });
    });

    await expect(adapter.generate(REQUEST)).rejects.toMatchObject({
      code: 'INVALID_REQUEST',
      detail: expect.stringContaining('function response turn') as unknown as string,
    });
  });

  it('memotong pesan panjang di 500 karakter dan tidak membawa kunci API', async () => {
    const adapter = new FakeGemini(envWith(), () => {
      throw new ApiError({ message: 'x'.repeat(900), status: 400 });
    });

    const failure = await adapter.generate(REQUEST).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(LlmError);
    const detail = failure instanceof LlmError ? (failure.detail ?? '') : '';
    // 500 characters plus the ellipsis that says it was cut.
    expect(detail).toHaveLength(LLM_ERROR_DETAIL_LIMIT + 1);
    expect(detail.endsWith('…')).toBe(true);
    // A log line is not a place for a key, however the provider worded its
    // complaint (SECURITY.md §3.7).
    expect(detail).not.toContain('kunci-palsu-untuk-test');
    expect(detail).not.toContain('Peran: agen pengadaan.');
  });

  it('menolak percakapan yang melanggar aturan giliran tanpa menyentuh jaringan', async () => {
    // The 400 this whole change is about, refused before it costs a request.
    const adapter = new FakeGemini(envWith(), () => answer('tidak akan dipanggil'));

    const failure = await adapter
      .generate({
        ...REQUEST,
        contents: [
          { role: 'user', parts: [{ text: 'Susun rencana.' }] },
          { role: 'model', parts: [{ text: '{"steps":[]}' }] },
        ],
      })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(LlmError);
    expect(failure).toMatchObject({ code: 'INVALID_REQUEST' });
    expect(failure instanceof LlmError ? failure.detail : '').toContain('LAST_TURN_NOT_USER');
    expect(adapter.asked).toEqual([]);
  });

  it('melaporkan error LlmError, bukan error SDK', async () => {
    const adapter = new FakeGemini(envWith(), () => {
      throw new Error('socket hang up');
    });

    const failure: unknown = await adapter.generate(REQUEST).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(LlmError);
    expect((failure as LlmError).retryable).toBe(true);
  });
});
