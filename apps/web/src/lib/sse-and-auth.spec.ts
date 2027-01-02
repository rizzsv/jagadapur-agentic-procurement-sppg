import type { AgentEvent } from '@dapurjaga/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { isSessionExpired } from './auth';
import { parseSseChunk, SSE_BACKOFF_MS, SseHttpError, streamAgentEventsWithReconnect } from './sse';

function makeSseResponse(chunks: readonly string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });
}

function readHeader(init: RequestInit | undefined, name: string): string | null {
  const headers = init?.headers;
  if (!headers) return null;
  if (headers instanceof Headers) return headers.get(name);
  if (Array.isArray(headers)) {
    const match = headers.find(([key]) => key.toLowerCase() === name.toLowerCase());
    return match ? match[1] : null;
  }
  const entry = Object.entries(headers).find(([key]) => key.toLowerCase() === name.toLowerCase());
  return entry ? entry[1] : null;
}

const STEP_STARTED_FRAME = [
  'id: evt-1',
  'event: step.started',
  `data: ${JSON.stringify({
    event: 'step.started',
    runId: 'run-1',
    at: '2027-01-03T17:00:01.000Z',
    sequence: 1,
    toolName: 'get_menu_plan',
    planStepId: null,
  })}`,
  '',
  '',
].join('\n');

const RUN_COMPLETED_FRAME = [
  'id: evt-2',
  'event: run.completed',
  `data: ${JSON.stringify({
    event: 'run.completed',
    runId: 'run-1',
    at: '2027-01-03T17:00:05.000Z',
    status: 'COMPLETED',
    phase: 'CLOSE',
    toolCallCount: 1,
    summary: 'Draf selesai.',
  })}`,
  '',
  '',
].join('\n');

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('parseSseChunk', () => {
  it('parses complete SSE frames and preserves incomplete remainder', () => {
    const chunk = [
      'id: 1',
      'event: plan.created',
      'data: {"event":"plan.created","runId":"r1"}',
      '',
      ': keep-alive comment',
      '',
      'id: 2',
      'event: step.started',
      'data: {"event":"step.started"',
    ].join('\n');

    const parsed = parseSseChunk(chunk);
    expect(parsed.messages).toHaveLength(1);
    expect(parsed.messages[0]).toEqual({
      id: '1',
      event: 'plan.created',
      data: '{"event":"plan.created","runId":"r1"}',
    });
    expect(parsed.remainder).toContain('id: 2');
  });

  it('handles CRLF line endings and multi-line data fields', () => {
    const chunk = 'event: step.completed\r\ndata: line1\r\ndata: line2\r\n\r\n';
    const parsed = parseSseChunk(chunk);
    expect(parsed.messages).toEqual([{ id: null, event: 'step.completed', data: 'line1\nline2' }]);
    expect(parsed.remainder).toBe('');
  });
});

describe('streamAgentEventsWithReconnect', () => {
  it('retries with Last-Event-ID using 1-5s backoff delays and triggers fallback after exhaustion', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(makeSseResponse([STEP_STARTED_FRAME]))
      .mockRejectedValue(new Error('network reset'));
    vi.stubGlobal('fetch', fetchMock);

    const delays: number[] = [];
    const reconnects: { attempt: number; delayMs: number }[] = [];
    const events: AgentEvent[] = [];
    const onFallbackPolling = vi.fn();
    const controller = new AbortController();

    await streamAgentEventsWithReconnect({
      path: '/api/v1/agent-runs/run-1/stream',
      token: 'jwt-token',
      signal: controller.signal,
      onEvent: (event) => {
        events.push(event);
      },
      onReconnecting: (attempt, delayMs) => {
        reconnects.push({ attempt, delayMs });
      },
      onFallbackPolling,
      sleep: (delayMs) => {
        delays.push(delayMs);
        return Promise.resolve();
      },
    });

    expect(events).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1 + SSE_BACKOFF_MS.length);
    expect(delays).toEqual([...SSE_BACKOFF_MS]);
    expect(reconnects).toEqual([
      { attempt: 1, delayMs: 1000 },
      { attempt: 2, delayMs: 2000 },
      { attempt: 3, delayMs: 4000 },
      { attempt: 4, delayMs: 5000 },
    ]);
    for (let i = 1; i < fetchMock.mock.calls.length; i += 1) {
      const init = fetchMock.mock.calls[i]?.[1];
      expect(readHeader(init, 'Last-Event-ID')).toBe('evt-1');
    }
    expect(onFallbackPolling).toHaveBeenCalledTimes(1);
  });

  it('resumes with Last-Event-ID and stops without fallback once a terminal event arrives', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(makeSseResponse([STEP_STARTED_FRAME]))
      .mockResolvedValueOnce(makeSseResponse([RUN_COMPLETED_FRAME]));
    vi.stubGlobal('fetch', fetchMock);

    const delays: number[] = [];
    const events: AgentEvent[] = [];
    const onFallbackPolling = vi.fn();

    await streamAgentEventsWithReconnect({
      path: '/api/v1/agent-runs/run-1/stream',
      token: 'jwt-token',
      signal: new AbortController().signal,
      onEvent: (event) => {
        events.push(event);
      },
      onFallbackPolling,
      sleep: (delayMs) => {
        delays.push(delayMs);
        return Promise.resolve();
      },
    });

    expect(events.map((e) => e.event)).toEqual(['step.started', 'run.completed']);
    expect(delays).toEqual([1000]);
    expect(readHeader(fetchMock.mock.calls[1]?.[1], 'Last-Event-ID')).toBe('evt-1');
    expect(onFallbackPolling).not.toHaveBeenCalled();
  });

  it.each([401, 403, 404])('stops immediately without retry on HTTP %i', async (status) => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status }));
    vi.stubGlobal('fetch', fetchMock);

    const onReconnecting = vi.fn();
    const onFallbackPolling = vi.fn();
    const sleep = vi.fn(() => Promise.resolve());

    await expect(
      streamAgentEventsWithReconnect({
        path: '/api/v1/agent-runs/run-1/stream',
        token: 'bad-token',
        signal: new AbortController().signal,
        onEvent: vi.fn(),
        onReconnecting,
        onFallbackPolling,
        sleep,
      }),
    ).rejects.toMatchObject({ name: 'SseHttpError', status });

    expect(SseHttpError).toBeDefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(onReconnecting).not.toHaveBeenCalled();
    expect(onFallbackPolling).not.toHaveBeenCalled();
    expect(sleep).not.toHaveBeenCalled();
  });
});

describe('isSessionExpired', () => {
  const baseSession = {
    accessToken: 'jwt-token',
    expiresAt: '2027-01-03T12:00:00.000Z',
    user: { id: 'u1', name: 'Rina', role: 'PENGAWAS_KEUANGAN' as const, sppgId: 'sppg-1' },
  };

  it('returns false before expiry and true at/after expiry', () => {
    expect(isSessionExpired(baseSession, new Date('2027-01-03T11:59:59.000Z'))).toBe(false);
    expect(isSessionExpired(baseSession, new Date('2027-01-03T12:00:00.000Z'))).toBe(true);
    expect(isSessionExpired({ ...baseSession, expiresAt: 'not-a-date' })).toBe(true);
  });
});
