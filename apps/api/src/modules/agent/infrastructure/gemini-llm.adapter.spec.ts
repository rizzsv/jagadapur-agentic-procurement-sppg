import { Logger } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import {
  ApiError,
  type GenerateContentParameters,
  type GenerateContentResponse,
} from '@google/genai';

import { ConfigService } from '../../../config/config.service.js';
import type { Env } from '../../../config/env.schema.js';
import { LLM_ERROR_DETAIL_LIMIT, LlmError, type LlmTurnRequest } from '../domain/llm-port.js';

import { INITIAL_SOURCING_PROGRESS } from '../domain/sourcing-progress.js';

import { GeminiLlmAdapter } from './gemini-llm.adapter.js';

/**
 * The retry ladder (AI_AGENT.md §6).
 *
 * No network and no key: the one call to the SDK is overridden, which is why it
 * is its own method. What is tested is the ladder — one attempt on the primary,
 * then the fallback with two retries, then an error that names what gave up — because that is the
 * behaviour a demo depends on when Gemini rate limits mid-presentation.
 */

const REQUEST: LlmTurnRequest = {
  systemInstruction: 'Peran: agen pengadaan.',
  contents: [{ role: 'user', parts: [{ text: 'Susun rencana.' }] }],
  tools: [{ name: 'get_menu_plan', description: 'menu', parameters: { type: 'object' } }],
  // No ceiling from the run: these tests are about the adapter's own.
  budgetMs: null,
  run: {
    runId: 'run-1',
    sppgId: 'sppg-1',
    goal: 'Belanja.',
    serviceDates: [],
    turnIndex: 0,
    acting: false,
    gate: 'NONE',
    approvalId: null,
    lastCall: null,
    sourcing: INITIAL_SOURCING_PROGRESS,
    model: '',
  },
};

function envWith(overrides: Partial<Env> = {}): ConfigService {
  return new ConfigService({
    GEMINI_MODEL: 'model-utama',
    GEMINI_FALLBACK_MODEL: 'model-cadangan',
    GEMINI_API_KEY: 'kunci-palsu-untuk-test',
    // The same defaults `parseEnv` would supply. Spelled out because this
    // helper builds an `Env` by hand and the adapter now reads both.
    GEMINI_THINKING_LEVEL: 'low',
    GEMINI_TIMEOUT_MS: 45_000,
    GEMINI_INPUT_TPM_BUDGET: 200_000,
    GEMINI_RPM_BUDGET: 12,
    AGENT_MODE: 'live',
    ...overrides,
  } as Env);
}

function answer(
  text: string,
  modelVersion = 'model-utama',
  promptTokenCount = 10,
): GenerateContentResponse {
  return {
    candidates: [{ content: { role: 'model', parts: [{ text }] } }],
    modelVersion,
    usageMetadata: { promptTokenCount, candidatesTokenCount: 4, totalTokenCount: 14 },
    functionCalls: [],
  } as unknown as GenerateContentResponse;
}

/** An answer that reports thinking tokens, as the live run's did. */
function thinkingAnswer(): GenerateContentResponse {
  return {
    candidates: [{ content: { role: 'model', parts: [{ text: '{"steps":[]}' }] } }],
    modelVersion: 'model-utama',
    usageMetadata: {
      promptTokenCount: 1_776,
      candidatesTokenCount: 318,
      totalTokenCount: 4_194,
      thoughtsTokenCount: 2_100,
    },
    functionCalls: [],
  } as unknown as GenerateContentResponse;
}

/** An adapter whose SDK call is a script. Records which model was asked. */
class FakeGemini extends GeminiLlmAdapter {
  public readonly asked: string[] = [];
  public readonly slept: number[] = [];
  /** Every set of parameters the SDK would have been called with. */
  public readonly params: GenerateContentParameters[] = [];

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
    this.params.push(params);
    return Promise.resolve(this.script(model, attempt));
  }
}

/**
 * An adapter whose primary model never answers at all.
 *
 * The failure the deadline exists for: not an error, but silence. The call
 * resolves only when its own abort signal fires, which is what a real hanging
 * request does — and what no previous test could express, because the adapter
 * had no deadline to fire.
 */
class HangingGemini extends FakeGemini {
  public constructor(
    config: ConfigService,
    private readonly hangingModel: string,
    answerWith: (model: string, attempt: number) => GenerateContentResponse,
  ) {
    super(config, answerWith);
  }

  protected override async send(
    params: GenerateContentParameters,
  ): Promise<GenerateContentResponse> {
    if (params.model !== this.hangingModel) {
      return super.send(params);
    }
    this.asked.push(params.model);
    this.params.push(params);
    const signal = params.config?.abortSignal;
    if (signal === undefined) {
      throw new Error(
        'Adapter tidak mengirim abortSignal, jadi panggilan ini tidak bisa dibatalkan.',
      );
    }
    return new Promise<GenerateContentResponse>((_resolve, reject) => {
      signal.addEventListener('abort', () => {
        reject(signal.reason as Error);
      });
    });
  }
}

function rateLimited(): never {
  throw new ApiError({ message: 'rate limited', status: 429 });
}

/**
 * A 429 as the free tier sends it: the SDK puts the whole JSON body in
 * `message`, with the quota's name and the wait among the details.
 */
function quotaExceeded(options: { per: 'Minute' | 'Day' | null; retryDelay?: string }): never {
  const details: unknown[] = [];
  if (options.per !== null) {
    details.push({
      '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
      violations: [
        {
          quotaMetric:
            'generativelanguage.googleapis.com/generate_content_free_tier_input_token_count',
          quotaId: `GenerateContentInputTokensPerModelPer${options.per}-FreeTier`,
          quotaValue: '250000',
        },
      ],
    });
  }
  if (options.retryDelay !== undefined) {
    details.push({
      '@type': 'type.googleapis.com/google.rpc.RetryInfo',
      retryDelay: options.retryDelay,
    });
  }
  throw new ApiError({
    message: JSON.stringify({
      error: { code: 429, message: 'You exceeded your current quota.', details },
    }),
    status: 429,
  });
}

/** An adapter whose clock moves only when it is told to, so waiting costs no time. */
class ClockedGemini extends GeminiLlmAdapter {
  public readonly asked: string[] = [];
  public readonly slept: number[] = [];
  private time = 0;

  public constructor(
    config: ConfigService,
    private readonly script: (model: string, attempt: number) => GenerateContentResponse,
  ) {
    super(
      config,
      (ms) => {
        this.slept.push(ms);
        this.advance(ms);
        return Promise.resolve();
      },
      () => this.time,
    );
  }

  public advance(ms: number): void {
    this.time += ms;
  }

  protected override async send(
    params: GenerateContentParameters,
  ): Promise<GenerateContentResponse> {
    const attempt = this.asked.filter((name) => name === params.model).length;
    this.asked.push(params.model);
    return Promise.resolve(this.script(params.model, attempt));
  }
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

  it('langsung pindah ke model cadangan pada 429 pertama model utama', async () => {
    const adapter = new FakeGemini(envWith(), (model) => {
      if (model === 'model-utama') {
        rateLimited();
      }
      return answer('dijawab cadangan', 'model-cadangan');
    });

    const result = await adapter.generate(REQUEST);

    // No second try on the primary: the live run paid ninety seconds a turn
    // for those retries and never once got an answer from them (KAN-28).
    expect(result.model).toBe('model-cadangan');
    expect(result.usedFallback).toBe(true);
    expect(adapter.asked).toEqual(['model-utama', 'model-cadangan']);
    expect(adapter.slept).toEqual([]);
  });

  it('tidak memanggil model utama lagi begitu run menempel ke cadangan', async () => {
    const adapter = new FakeGemini(envWith(), (model) => {
      if (model === 'model-utama') {
        rateLimited();
      }
      return answer('dijawab cadangan', 'model-cadangan');
    });

    const first = await adapter.generate(REQUEST);
    const second = await adapter.generate({
      ...REQUEST,
      useFallback: first.usedFallback === true,
    });

    expect(second.usedFallback).toBe(true);
    expect(adapter.asked).toEqual(['model-utama', 'model-cadangan', 'model-cadangan']);
  });

  it('mulai lagi dari model utama untuk permintaan run lain', async () => {
    // The adapter is shared by every run, so it must remember nothing itself.
    const adapter = new FakeGemini(envWith(), (model, attempt) => {
      if (model === 'model-utama' && attempt === 0) {
        rateLimited();
      }
      return answer('jawaban', model);
    });

    await adapter.generate(REQUEST);
    const otherRun = await adapter.generate(REQUEST);

    expect(otherRun.model).toBe('model-utama');
    expect(otherRun.usedFallback).toBe(false);
  });

  it('mencoba ulang model cadangan dua kali dengan backoff', async () => {
    const adapter = new FakeGemini(envWith(), (model, attempt) => {
      if (model === 'model-utama' || attempt < 2) {
        rateLimited();
      }
      return answer('berhasil di percobaan ketiga', 'model-cadangan');
    });

    const result = await adapter.generate(REQUEST);

    expect(result.text).toBe('berhasil di percobaan ketiga');
    // Exponential, and short: a run has five minutes in total, so a ladder that
    // waited thirty seconds would spend the run on waiting.
    expect(adapter.slept).toEqual([500, 1_000]);
  });

  it('gagal dengan alasan yang menyebut model cadangan kalau keduanya menolak', async () => {
    const adapter = new FakeGemini(envWith(), () => rateLimited());

    await expect(adapter.generate(REQUEST)).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      message: expect.stringContaining('model-cadangan') as unknown as string,
    });
    // One attempt on the primary, three on the fallback, then the run fails.
    expect(adapter.asked).toHaveLength(4);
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

  it('memperlakukan 5xx seperti 429', async () => {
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
            { name: 'kirim_po_ke_pemasok', args: {} },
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

  it('mengirim thinkingConfig sesuai GEMINI_THINKING_LEVEL', async () => {
    // Left unsaid, gemini-3 thinks for as long as it likes, and the first live
    // run spent 163 detik on one planning turn for 318 token jawaban (KAN-21).
    const adapter = new FakeGemini(envWith({ GEMINI_THINKING_LEVEL: 'minimal' }), () =>
      answer('{"steps":[]}'),
    );

    await adapter.generate(REQUEST);

    expect(adapter.params[0]?.config?.thinkingConfig).toEqual({ thinkingLevel: 'MINIMAL' });
  });

  it('memakai level low kalau env tidak menyebut apa-apa', async () => {
    const adapter = new FakeGemini(envWith(), () => answer('{"steps":[]}'));

    await adapter.generate(REQUEST);

    expect(adapter.params[0]?.config?.thinkingConfig).toEqual({ thinkingLevel: 'LOW' });
  });

  it('mencatat token berpikir yang dilaporkan model', async () => {
    const adapter = new FakeGemini(envWith(), () => thinkingAnswer());

    const result = await adapter.generate(REQUEST);

    expect(result.usage).toEqual({
      promptTokens: 1_776,
      responseTokens: 318,
      totalTokens: 4_194,
      thoughtTokens: 2_100,
    });
  });

  it('membatalkan panggilan yang melewati batas waktu lalu memakai model cadangan', async () => {
    // The whole point of the deadline: a turn that never comes back used to be
    // unstoppable, and the run died of old age with nothing to show. The
    // fallback is a different model on a different quota — in the live run it
    // answered in one second what the primary had not answered in three
    // minutes.
    const adapter = new HangingGemini(envWith({ GEMINI_TIMEOUT_MS: 1_000 }), 'model-utama', () =>
      answer('{"steps":[]}', 'model-cadangan'),
    );

    const result = await adapter.generate(REQUEST);

    expect(result.model).toBe('model-cadangan');
    // One attempt on the primary, abandoned, then the fallback.
    expect(adapter.asked).toEqual(['model-utama', 'model-cadangan']);
  });

  it('berhenti tanpa memanggil model kedua kalau sisa waktu run sudah habis', async () => {
    // Decision 3: the run's clock outranks the adapter's. A run with nothing
    // left must not spend another 45 seconds discovering that.
    const adapter = new HangingGemini(envWith(), 'model-utama', () => answer('tidak dipakai'));

    const failure = await adapter
      .generate({ ...REQUEST, budgetMs: 0 })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(LlmError);
    expect(failure).toMatchObject({ code: 'SERVER_ERROR' });
    expect(adapter.asked).toEqual([]);
  });

  it('memotong batas satu panggilan ke sisa waktu run kalau sisa waktu lebih pendek', async () => {
    // The run's clock outranks the adapter's: 900 ms left means the call gets
    // 900 ms, not the 60 detik this adapter is configured for, and once those
    // are gone no further model is asked. The orchestrator then reports the
    // run as stopped by its time limit rather than failed.
    const adapter = new HangingGemini(envWith({ GEMINI_TIMEOUT_MS: 60_000 }), 'model-utama', () =>
      answer('{"steps":[]}', 'model-cadangan'),
    );

    const startedAt = Date.now();
    const failure = await adapter
      .generate({ ...REQUEST, budgetMs: 900 })
      .catch((error: unknown) => error);

    expect(Date.now() - startedAt).toBeLessThan(10_000);
    expect(failure).toMatchObject({ code: 'SERVER_ERROR' });
    expect(adapter.asked).toEqual(['model-utama']);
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

describe('GeminiLlmAdapter menjaga anggaran token per menit (KAN-24)', () => {
  /** Every turn costs 90 tokens by the model's own count, out of 200. */
  const budgeted = () =>
    new ClockedGemini(envWith({ GEMINI_INPUT_TPM_BUDGET: 200 }), (model) =>
      answer('ok', model, 90),
    );

  it('menahan giliran yang tidak muat sampai giliran lama keluar dari jendela', async () => {
    const adapter = budgeted();

    const first = await adapter.generate(REQUEST);
    adapter.advance(10_000);
    await adapter.generate(REQUEST);
    adapter.advance(10_000);
    const third = await adapter.generate(REQUEST);

    expect(first.quotaWaitMs).toBe(0);
    // Sent, not refused: the first turn is forty seconds from leaving.
    expect(adapter.slept).toEqual([40_000]);
    expect(third.quotaWaitMs).toBe(40_000);
    expect(adapter.asked).toHaveLength(3);
  });

  it('menahan permintaan di atas jatah per menit sebelum ditolak, untuk semua run bersama', async () => {
    const adapter = new ClockedGemini(envWith({ GEMINI_RPM_BUDGET: 3 }), () => answer('ok'));

    // Two runs side by side: the adapter is one, and so is the quota.
    for (const runId of ['run-a', 'run-b', 'run-a', 'run-b']) {
      await adapter.generate({ ...REQUEST, run: { ...REQUEST.run, runId } });
      adapter.advance(1_000);
    }

    expect(adapter.slept).toEqual([57_000]);
    expect(adapter.asked).toHaveLength(4);
  });

  it('menghitung tiap model sendiri, karena kuotanya juga per model', async () => {
    const adapter = budgeted();

    await adapter.generate(REQUEST);
    await adapter.generate(REQUEST);
    await adapter.generate({ ...REQUEST, useFallback: true });

    expect(adapter.slept).toEqual([]);
  });

  it('tidak menunggu melewati tenggat run', async () => {
    const adapter = budgeted();

    await adapter.generate(REQUEST);
    await adapter.generate(REQUEST);
    const result = await adapter.generate({ ...REQUEST, budgetMs: 30_000 });

    // A refusal is still possible; running out of time while waiting is certain.
    expect(adapter.slept).toEqual([]);
    expect(result.text).toBe('ok');
  });
});

describe('GeminiLlmAdapter saat kuota habis (KAN-43)', () => {
  const PRIMARY = 'model-utama';
  const FALLBACK = 'model-cadangan';
  const SAME_MODEL = envWith({ GEMINI_FALLBACK_MODEL: PRIMARY });

  it('menunggu retryDelay lalu berhasil di model utama', async () => {
    const adapter = new ClockedGemini(envWith(), (_model, attempt) =>
      attempt === 0 ? quotaExceeded({ per: 'Minute', retryDelay: '37s' }) : answer('pulih'),
    );

    const result = await adapter.generate({ ...REQUEST, budgetMs: 200_000 });

    expect(result).toMatchObject({ text: 'pulih', usedFallback: false, quotaWaitMs: 37_000 });
    expect(adapter.asked).toEqual([PRIMARY, PRIMARY]);
    expect(adapter.slept).toEqual([37_000]);
  });

  it('pindah ke cadangan kalau sesudah menunggu masih 429', async () => {
    const adapter = new ClockedGemini(envWith(), (model) =>
      model === PRIMARY
        ? quotaExceeded({ per: 'Minute', retryDelay: '12.5s' })
        : answer('dari cadangan', FALLBACK),
    );

    const result = await adapter.generate(REQUEST);

    expect(result).toMatchObject({ model: FALLBACK, usedFallback: true, quotaWaitMs: 12_500 });
    expect(adapter.asked).toEqual([PRIMARY, PRIMARY, FALLBACK]);
    expect(adapter.slept).toEqual([12_500]);
  });

  it('langsung pindah ke cadangan pada kuota harian, walau ada retryDelay', async () => {
    // Google sends a retryDelay with a spent daily quota too. Waiting for it
    // would only ask the same empty quota again.
    const adapter = new ClockedGemini(envWith(), (model) =>
      model === PRIMARY
        ? quotaExceeded({ per: 'Day', retryDelay: '20s' })
        : answer('dari cadangan', FALLBACK),
    );

    const result = await adapter.generate(REQUEST);

    expect(result).toMatchObject({ usedFallback: true, quotaWaitMs: 0 });
    expect(adapter.asked).toEqual([PRIMARY, FALLBACK]);
    expect(adapter.slept).toEqual([]);
  });

  it.each([
    ['tanpa retryDelay', { per: 'Minute' } as const],
    ['dengan retryDelay di atas batas', { per: 'Minute', retryDelay: '900s' } as const],
  ])('menunggu paling lama 60 detik: kuota per menit %s', async (_name, quota) => {
    const adapter = new ClockedGemini(envWith(), (_model, attempt) =>
      attempt === 0 ? quotaExceeded(quota) : answer('pulih'),
    );

    await adapter.generate(REQUEST);

    expect(adapter.slept).toEqual([60_000]);
  });

  it('tidak menunggu melewati sisa waktu run', async () => {
    const adapter = new ClockedGemini(envWith(), (model) =>
      model === PRIMARY
        ? quotaExceeded({ per: 'Minute', retryDelay: '37s' })
        : answer('dari cadangan', FALLBACK),
    );

    const result = await adapter.generate({ ...REQUEST, budgetMs: 30_000 });

    // A wait that would use up the run leaves no time for the answer.
    expect(adapter.slept).toEqual([]);
    expect(result.usedFallback).toBe(true);
  });

  it('juga menunggu di model cadangan, bukan membakar percobaan ulangnya', async () => {
    const adapter = new ClockedGemini(envWith(), (_model, attempt) =>
      attempt === 0 ? quotaExceeded({ per: 'Minute', retryDelay: '5s' }) : answer('ok', FALLBACK),
    );

    const result = await adapter.generate({ ...REQUEST, useFallback: true });

    expect(result.quotaWaitMs).toBe(5_000);
    expect(adapter.asked).toEqual([FALLBACK, FALLBACK]);
  });

  it('menunggu paling banyak tiga kali, lalu menyebut berapa kali dan berapa lama', async () => {
    const adapter = new ClockedGemini(SAME_MODEL, () =>
      quotaExceeded({ per: 'Minute', retryDelay: '10s' }),
    );

    await expect(adapter.generate(REQUEST)).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      message: expect.stringContaining(
        'Sudah menunggu kuota 3 kali, total 30 detik; batas menunggu per giliran habis.',
      ) as unknown as string,
      // What the provider said survives the longer message.
      detail: expect.stringContaining('You exceeded your current quota') as unknown as string,
    });
    expect(adapter.asked).toHaveLength(4);
    expect(adapter.slept).toEqual([10_000, 10_000, 10_000]);
  });

  it('membagi tiga tunggu itu di antara model utama dan cadangan', async () => {
    const adapter = new ClockedGemini(envWith(), () =>
      quotaExceeded({ per: 'Minute', retryDelay: '10s' }),
    );

    await expect(adapter.generate(REQUEST)).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    // One wait for the primary: the fallback's own quota may well be free.
    expect(adapter.asked).toEqual([PRIMARY, PRIMARY, FALLBACK, FALLBACK, FALLBACK]);
    expect(adapter.slept).toHaveLength(3);
  });

  it('menunggu sampai jendela kosong kalau itu lebih lama dari retryDelay', async () => {
    // The live run of 25 December: told to wait two seconds a moment after it
    // had filled the minute, and refused again when it did.
    const adapter = new ClockedGemini(envWith(), (_model, attempt) =>
      attempt === 1 ? quotaExceeded({ per: 'Minute', retryDelay: '2s' }) : answer('ok', FALLBACK),
    );
    const request = { ...REQUEST, useFallback: true };

    await adapter.generate(request);
    adapter.advance(5_000);
    const result = await adapter.generate(request);

    expect(adapter.slept).toEqual([55_000]);
    expect(result.quotaWaitMs).toBe(55_000);
  });

  it('berkata jujur kalau yang habis kuota harian atau waktu run', async () => {
    const daily = new ClockedGemini(SAME_MODEL, () =>
      quotaExceeded({ per: 'Day', retryDelay: '5s' }),
    );
    await expect(daily.generate(REQUEST)).rejects.toMatchObject({
      message: expect.stringContaining(
        'yang habis kuota harian Gemini untuk semua pengunjung demo ini. Kuota kembali tengah malam waktu Pasifik (sekitar 15.00 WIB); mulai run baru sesudah itu.',
      ) as unknown as string,
    });
    expect(daily.asked).toHaveLength(1);

    const late = new ClockedGemini(SAME_MODEL, () =>
      quotaExceeded({ per: 'Minute', retryDelay: '40s' }),
    );
    await expect(late.generate({ ...REQUEST, budgetMs: 60_000 })).rejects.toMatchObject({
      message: expect.stringContaining(
        'Sudah menunggu kuota 1 kali, total 40 detik; sisa waktu run tidak cukup',
      ) as unknown as string,
    });
  });

  it('tidak mengaku memakai cadangan kalau modelnya sama', async () => {
    const adapter = new ClockedGemini(SAME_MODEL, (_model, attempt) => {
      if (attempt === 0) {
        throw new ApiError({ message: 'server error', status: 503 });
      }
      return answer('pulih');
    });

    // A 5xx still gets its retries, since there is no other model to ask.
    await expect(adapter.generate(REQUEST)).resolves.toMatchObject({ usedFallback: false });
  });

  it('memberi peringatan sekali saat start kalau cadangan sama dengan utama', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      const adapter = new ClockedGemini(SAME_MODEL, () => answer('ok'));
      await adapter.generate(REQUEST);
      await adapter.generate(REQUEST);
      expect(warn.mock.calls.map(([message]) => String(message))).toEqual([
        expect.stringContaining(
          'model cadangan sama dengan model utama, fallback tidak berguna',
        ) as unknown as string,
      ]);

      warn.mockClear();
      expect(new ClockedGemini(envWith(), () => answer('ok')).asked).toEqual([]);
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it.each([
    [
      'HTTP 503 UNAVAILABLE',
      (): never => {
        throw new ApiError({
          message: JSON.stringify({
            error: { code: 503, message: 'Model overloaded: RAHASIA', status: 'UNAVAILABLE' },
          }),
          status: 503,
        });
      },
    ],
    [
      'HTTP 500',
      (): never => {
        throw new ApiError({ message: 'bukan JSON: RAHASIA', status: 500 });
      },
    ],
    [
      'jaringan ECONNRESET',
      (): never => {
        throw new TypeError('fetch failed RAHASIA', { cause: { code: 'ECONNRESET' } });
      },
    ],
    [
      'jaringan tanpa kode',
      (): never => {
        throw new TypeError('fetch failed', { cause: { code: 'RAHASIA dari kunci' } });
      },
    ],
    [
      'jawaban kosong MAX_TOKENS',
      (): GenerateContentResponse =>
        ({ candidates: [{ finishReason: 'MAX_TOKENS' }] }) as unknown as GenerateContentResponse,
    ],
  ])('mencatat sebab gagalnya model utama: %s', async (cause, fail) => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      const adapter = new FakeGemini(envWith(), (model) =>
        model === 'model-utama' ? fail() : answer('ok', 'model-cadangan'),
      );
      await adapter.generate(REQUEST);
      const logged = warn.mock.calls.map(([message]) => String(message)).join('\n');

      expect(logged).toContain(`ke model-utama gagal (SERVER_ERROR, ${cause}, `);
      // Hanya kode yang boleh keluar: bukan pesan penyedia, prompt, atau kunci.
      for (const secret of ['RAHASIA', 'kunci-palsu', 'Peran:', 'Susun rencana']) {
        expect(logged).not.toContain(secret);
      }
    } finally {
      warn.mockRestore();
    }
  });

  it('mencatat timeout beserta batasnya, terpisah dari status HTTP', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      const adapter = new HangingGemini(envWith({ GEMINI_TIMEOUT_MS: 1_000 }), 'model-utama', () =>
        answer('ok', 'model-cadangan'),
      );
      await adapter.generate(REQUEST);
      const logged = warn.mock.calls.map(([message]) => String(message)).join('\n');

      expect(logged).toContain('ke model-utama gagal (SERVER_ERROR, timeout 1000 ms, ');
      expect(logged).not.toContain('HTTP');
    } finally {
      warn.mockRestore();
    }
  });
});
