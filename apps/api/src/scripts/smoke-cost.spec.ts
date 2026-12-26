import { describe, expect, it } from '@jest/globals';
import type { AgentStepDetail } from '@dapurjaga/shared';

import { describeCost } from './smoke-cost.js';

function step(overrides: Partial<AgentStepDetail>): AgentStepDetail {
  return {
    sequence: 0,
    type: 'TOOL_CALL',
    toolName: 'check_compliance',
    args: {},
    result: {},
    ok: true,
    errorCode: null,
    errorMessage: null,
    model: 'gemini',
    promptTokens: 1_200,
    responseTokens: 10,
    thoughtTokens: null,
    modelDurationMs: 2_000,
    quotaWaitMs: 0,
    startedAt: null,
    durationMs: 900,
    at: '2027-01-04T03:00:00.000Z',
    summary: 's',
    ...overrides,
  };
}

describe('biaya run di laporan smoke', () => {
  it('menyebut token masuk per giliran, total tunggu, dan lama tiap check_compliance', () => {
    const lines = describeCost([
      step({ type: 'PLAN', toolName: null, promptTokens: 1_800 }),
      step({ sequence: 1, toolName: 'collect_quotes', quotaWaitMs: 37_000, promptTokens: 5_400 }),
      step({ sequence: 2 }),
      step({ sequence: 3, type: 'OBSERVATION', toolName: null, model: null, promptTokens: null }),
      step({ sequence: 4, durationMs: 1_100, promptTokens: 6_000 }),
    ]);

    expect(lines).toEqual([
      'Token masuk per giliran: #0 1.800, #1 5.400, #2 1.200, #4 6.000; terbesar 6.000.',
      'Total tunggu kuota (anggaran token dan 429): 37,0 detik.',
      'check_compliance: #2 0,9 detik, #4 1,1 detik.',
    ]);
  });

  it('jujur saat tidak ada model atau pemeriksaan', () => {
    expect(
      describeCost([step({ toolName: 'get_menu_plan', model: 'manual', promptTokens: null })]),
    ).toEqual([
      'Token masuk per giliran: tidak ada, model tidak dipanggil.',
      'Total tunggu kuota (anggaran token dan 429): 0,0 detik.',
      'check_compliance: tidak pernah dijalankan.',
    ]);
  });
});
