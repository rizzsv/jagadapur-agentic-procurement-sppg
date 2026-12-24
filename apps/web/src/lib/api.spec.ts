import { afterEach, describe, expect, it, vi } from 'vitest';

import { ApiError, decideApproval, demoLogin, probeApprovalDecisionRaw } from './api';

const VALID_HASH = 'a'.repeat(64);
const TAMPERED_HASH = 'b'.repeat(64);

function mockJsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('T-45 approval gate & API client enforcement', () => {
  it('surfaces 422 APPROVAL_HASH_MISMATCH when jury probe sends a tampered hash', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        mockJsonResponse(422, {
          error: {
            code: 'APPROVAL_HASH_MISMATCH',
            message: 'Isi dokumen berubah sejak persetujuan ditampilkan.',
            traceId: 'trace-test-1',
          },
        }),
      ),
    );

    const result = await probeApprovalDecisionRaw({
      approvalId: 'apr-1',
      token: 'jwt-dimas',
      decision: 'APPROVE',
      payloadHash: TAMPERED_HASH,
    });

    expect(result).toEqual({
      status: 422,
      code: 'APPROVAL_HASH_MISMATCH',
      message: 'Isi dokumen berubah sejak persetujuan ditampilkan.',
    });
  });

  it('surfaces 401 when jury probe sends a decision without an auth token', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        mockJsonResponse(401, {
          error: {
            code: 'UNAUTHORIZED',
            message: 'Token autentikasi diperlukan.',
            traceId: 'trace-test-2',
          },
        }),
      ),
    );

    const result = await probeApprovalDecisionRaw({
      approvalId: 'apr-1',
      token: null,
      decision: 'APPROVE',
      payloadHash: VALID_HASH,
    });

    expect(result.status).toBe(401);
    expect(result.code).toBe('UNAUTHORIZED');
  });

  it('throws typed ApiError on 403 SELF_APPROVAL_FORBIDDEN (maker != checker)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        mockJsonResponse(403, {
          error: {
            code: 'SELF_APPROVAL_FORBIDDEN',
            message: 'Pembuat pengajuan tidak boleh menyetujui pengajuannya sendiri.',
            traceId: 'trace-test-3',
          },
        }),
      ),
    );

    await expect(
      decideApproval('jwt-rina', 'apr-1', {
        decision: 'APPROVE',
        payloadHash: VALID_HASH,
      }),
    ).rejects.toMatchObject({
      name: 'ApiError',
      status: 403,
      code: 'SELF_APPROVAL_FORBIDDEN',
    });
  });

  it('throws typed ApiError on 422 APPROVAL_HASH_MISMATCH so the card can offer reload recovery', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        mockJsonResponse(422, {
          error: {
            code: 'APPROVAL_HASH_MISMATCH',
            message: 'Muat ulang kartu karena isi pengajuan sudah berubah.',
            traceId: 'trace-test-4',
          },
        }),
      ),
    );

    await expect(
      decideApproval('jwt-dimas', 'apr-1', {
        decision: 'APPROVE',
        payloadHash: TAMPERED_HASH,
      }),
    ).rejects.toMatchObject({
      name: 'ApiError',
      status: 422,
      code: 'APPROVAL_HASH_MISMATCH',
      message: 'Muat ulang kartu karena isi pengajuan sudah berubah.',
    });
  });

  it('rejects malformed API responses against shared Zod schemas', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(mockJsonResponse(200, { wrong: true })));

    await expect(demoLogin('PENGAWAS_KEUANGAN')).rejects.toBeInstanceOf(ApiError);
  });
});
