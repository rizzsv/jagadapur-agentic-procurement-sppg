'use client';

import { AgentEventSchema, isTerminalAgentEvent, type AgentEvent } from '@dapurjaga/shared';

import { API_BASE_URL } from './api';

export const SSE_BACKOFF_MS = [1000, 2000, 4000, 5000] as const;
const NON_RETRYABLE_STATUSES = new Set([401, 403, 404]);

export class SseHttpError extends Error {
  public readonly status: number;

  public constructor(status: number, message?: string) {
    super(message ?? `Stream gagal dibuka (HTTP ${String(status)})`);
    this.name = 'SseHttpError';
    this.status = status;
  }
}

export interface ParsedSseMessage {
  readonly id: string | null;
  readonly event: string | null;
  readonly data: string;
}

export interface StreamAgentEventsOptions {
  readonly path: string;
  readonly token?: string | null;
  readonly lastEventId?: string | null;
  readonly signal: AbortSignal;
  readonly onEvent: (event: AgentEvent, eventId: string | null) => void;
  readonly onOpen?: () => void;
}

export interface StreamReconnectOptions extends StreamAgentEventsOptions {
  readonly onReconnecting?: (attempt: number, delayMs: number) => void;
  readonly onFallbackPolling?: () => void;
  readonly reconnectOnClose?: boolean;
  readonly sleep?: (delayMs: number, signal: AbortSignal) => Promise<void>;
}

/** Pure SSE frame parser for `fetch` + `ReadableStream` (FRONTEND.md §3.6). */
export function parseSseChunk(buffer: string): {
  readonly messages: readonly ParsedSseMessage[];
  readonly remainder: string;
} {
  const blocks = buffer.replaceAll('\r\n', '\n').split('\n\n');
  const remainder = blocks.pop() ?? '';
  const messages: ParsedSseMessage[] = [];

  for (const block of blocks) {
    if (block.trim().length === 0) continue;
    let id: string | null = null;
    let event: string | null = null;
    const dataLines: string[] = [];

    for (const line of block.split('\n')) {
      if (line.startsWith(':')) continue;
      const colonIdx = line.indexOf(':');
      const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
      const raw = colonIdx === -1 ? '' : line.slice(colonIdx + 1);
      const value = raw.startsWith(' ') ? raw.slice(1) : raw;
      if (field === 'id') id = value;
      else if (field === 'event') event = value;
      else if (field === 'data') dataLines.push(value);
    }
    if (dataLines.length > 0) messages.push({ id, event, data: dataLines.join('\n') });
  }
  return { messages, remainder };
}

function emitValidEvent(
  message: ParsedSseMessage,
  onEvent: (event: AgentEvent, eventId: string | null) => void,
): void {
  let json: unknown;
  try {
    json = JSON.parse(message.data);
  } catch {
    return;
  }
  const parsed = AgentEventSchema.safeParse(json);
  if (parsed.success) onEvent(parsed.data, message.id);
}

/** Opens an authenticated SSE stream via `fetch` + `ReadableStream`. */
export async function streamAgentEvents(options: StreamAgentEventsOptions): Promise<void> {
  const headers: Record<string, string> = { accept: 'text/event-stream' };
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.lastEventId) headers['Last-Event-ID'] = options.lastEventId;

  const response = await fetch(`${API_BASE_URL}${options.path}`, {
    method: 'GET',
    cache: 'no-store',
    headers,
    signal: options.signal,
  });
  if (!response.ok) throw new SseHttpError(response.status);
  if (!response.body) throw new Error('Stream body tidak tersedia');

  options.onOpen?.();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const { messages, remainder } = parseSseChunk(buffer);
      buffer = remainder;
      for (const message of messages) emitValidEvent(message, options.onEvent);
    }
  } finally {
    reader.releaseLock();
  }
}

function defaultSleep(delayMs: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

interface ReconnectCursor {
  lastEventId: string | null;
  terminalReached: boolean;
  receivedEvent: boolean;
}

async function runReconnectAttempt(
  options: StreamReconnectOptions,
  cursor: ReconnectCursor,
): Promise<'done' | 'retry'> {
  cursor.receivedEvent = false;
  try {
    await streamAgentEvents({
      ...options,
      lastEventId: cursor.lastEventId,
      onEvent: (event, eventId) => {
        cursor.receivedEvent = true;
        if (eventId) cursor.lastEventId = eventId;
        if (isTerminalAgentEvent(event)) cursor.terminalReached = true;
        options.onEvent(event, eventId);
      },
    });
    return cursor.terminalReached || options.signal.aborted || options.reconnectOnClose === false
      ? 'done'
      : 'retry';
  } catch (err) {
    if (options.signal.aborted) return 'done';
    if (err instanceof SseHttpError && NON_RETRYABLE_STATUSES.has(err.status)) throw err;
    return 'retry';
  }
}

/** Auto-reconnecting SSE with `Last-Event-ID` and 1-5s backoff (FRONTEND.md §3.6). */
export async function streamAgentEventsWithReconnect(
  options: StreamReconnectOptions,
): Promise<void> {
  const sleep = options.sleep ?? defaultSleep;
  const cursor: ReconnectCursor = {
    lastEventId: options.lastEventId ?? null,
    terminalReached: false,
    receivedEvent: false,
  };
  let attempt = 0;

  while (!options.signal.aborted) {
    const outcome = await runReconnectAttempt(options, cursor);
    if (outcome === 'done') return;

    if (cursor.receivedEvent) attempt = 0;
    const delayMs = SSE_BACKOFF_MS[attempt];
    if (delayMs === undefined) {
      options.onFallbackPolling?.();
      return;
    }
    attempt += 1;
    options.onReconnecting?.(attempt, delayMs);
    await sleep(delayMs, options.signal);
  }
}
