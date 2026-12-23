import { describe, expect, it } from 'vitest';

import { isSessionExpired } from './auth';
import { parseSseChunk } from './sse';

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
    expect(parsed.messages).toEqual([
      { id: null, event: 'step.completed', data: 'line1\nline2' },
    ]);
    expect(parsed.remainder).toBe('');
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
