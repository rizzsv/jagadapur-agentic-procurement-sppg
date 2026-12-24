import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  ApiError,
  decideApproval,
  demoLogin,
  fetchActiveRules,
  probeApprovalDecisionRaw,
} from './api';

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

  it('validates live active rule config from GET /api/v1/rules/active', async () => {
    const validPayload = {
      version: 1,
      effectiveFrom: '2027-01-01T00:00:00.000Z',
      note: 'Aturan awal SPPG',
      params: {
        minSuppliers: 15,
        maxSupplierShare: 0.2,
        localSupplierTarget: 0.6,
        invoiceTolerance: 0.02,
        maxPortionsPerDay: 3000,
        ingredientBudgetPerPortion: {
          kelompokA: '8000',
          kelompokB: '10000',
        },
        maxOperationalPerPortion: '3000',
        forbiddenItems: ['Minyakita', 'LPG 3 kg', 'Beras SPHP'],
        mandatoryPortalItems: ['Beras', 'Minyak Goreng', 'Ayam'],
      },
    };
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(mockJsonResponse(200, validPayload));
    vi.stubGlobal('fetch', fetchMock);

    const rules = await fetchActiveRules('jwt-rina');

    expect(rules).toEqual(validPayload);
    const firstCall = fetchMock.mock.calls[0];
    const requestUrl = typeof firstCall?.[0] === 'string' ? firstCall[0] : '';
    expect(requestUrl).toContain('/api/v1/rules/active');
    expect((firstCall?.[1]?.headers as Record<string, string>).authorization).toBe(
      'Bearer jwt-rina',
    );
  });

  it('rejects invalid active rule config payloads with INVALID_RESPONSE', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        mockJsonResponse(200, {
          version: 1,
          effectiveFrom: '2027-01-01T00:00:00.000Z',
          note: null,
          params: {
            minSuppliers: 15,
            maxSupplierShare: 20, // invalid: must be decimal in [0, 1]
          },
        }),
      ),
    );

    await expect(fetchActiveRules('jwt-rina')).rejects.toMatchObject({
      name: 'ApiError',
      code: 'INVALID_RESPONSE',
    });
  });
});
