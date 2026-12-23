'use client';

import { AgentEventSchema, type AgentEvent } from '@dapurjaga/shared';

import { API_BASE_URL } from './api';

export interface ParsedSseMessage {
  readonly id: string | null;
  readonly event: string | null;
  readonly data: string;
}

/**
 * Pure SSE frame parser so `fetch` + `ReadableStream` can carry the
 * `Authorization: Bearer` header (EventSource cannot; FRONTEND.md §3.6).
 */
export function parseSseChunk(buffer: string): {
  readonly messages: ParsedSseMessage[];
  readonly remainder: string;
} {
  const normalized = buffer.replaceAll('\r\n', '\n');
  const blocks = normalized.split('\n\n');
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
      const rawValue = colonIdx === -1 ? '' : line.slice(colonIdx + 1);
      const value = rawValue.startsWith(' ') ? rawValue.slice(1) : rawValue;

      if (field === 'id') id = value;
      else if (field === 'event') event = value;
      else if (field === 'data') dataLines.push(value);
    }

    if (dataLines.length > 0) {
      messages.push({ id, event, data: dataLines.join('\n') });
    }
  }

  return { messages, remainder };
}

export interface StreamAgentEventsOptions {
  readonly path: string;
  readonly token?: string | null;
  readonly lastEventId?: string | null;
  readonly signal: AbortSignal;
  readonly onEvent: (event: AgentEvent, eventId: string | null) => void;
  readonly onOpen?: () => void;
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
  if (parsed.success) {
    onEvent(parsed.data, message.id);
  }
}

/**
 * Opens an authenticated SSE stream via `fetch` + `ReadableStream` and emits
 * Zod-validated `AgentEvent` objects.
 */
export async function streamAgentEvents({
  path,
  token,
  lastEventId,
  signal,
  onEvent,
  onOpen,
}: StreamAgentEventsOptions): Promise<void> {
  const headers: Record<string, string> = { accept: 'text/event-stream' };
  if (token) {
    headers.authorization = `Bearer ${token}`;
  }
  if (lastEventId) {
    headers['last-event-id'] = lastEventId;
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: 'GET',
    cache: 'no-store',
    headers,
    signal,
  });

  if (!response.ok || !response.body) {
    throw new Error(`Stream gagal dibuka (HTTP ${String(response.status)})`);
  }

  onOpen?.();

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

      for (const message of messages) {
        emitValidEvent(message, onEvent);
      }
    }
  } finally {
    reader.releaseLock();
  }
}
