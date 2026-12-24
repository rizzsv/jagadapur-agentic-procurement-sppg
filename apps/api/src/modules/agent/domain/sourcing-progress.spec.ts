import { describe, expect, it } from '@jest/globals';

import {
  describeCompliance,
  INITIAL_SOURCING_PROGRESS,
  nextStep,
  observeSourcing,
  readSourcingProgress,
  repairsExhausted,
  rulesPassed,
  type SourcingProgress,
} from './sourcing-progress.js';

function finding(rule: string, ingredientCode: string | null, outcome = 'HOLD'): unknown {
  return {
    rule,
    outcome,
    exceptionAllowed: true,
    excepted: false,
    subject: ingredientCode === null ? {} : { ingredientCode },
    code: `${rule}_GAGAL`,
    facts: {},
  };
}

function check(progress: SourcingProgress, verdict: string, findings: unknown[] = []) {
  return observeSourcing(progress, {
    toolName: 'check_compliance',
    args: { phase: 'SOURCE' },
    data: { verdict, findings, truncated: false },
  });
}

function reallocate(progress: SourcingProgress) {
  return observeSourcing(progress, { toolName: 'allocate_suppliers', args: {}, data: {} });
}

const FAILING = [finding('R1', 'TELUR'), finding('R1', 'CABAI'), finding('R2', null)];

describe('kemajuan sourcing', () => {
  it('menyebut aturan dan bahan dari temuan tool', () => {
    const progress = check(INITIAL_SOURCING_PROGRESS, 'BLOCKED', FAILING);

    expect(describeCompliance(progress)).toBe(
      'check_compliance terakhir: BLOCKED (R1 di 2 bahan: CABAI, TELUR; R2 pada rencana keseluruhan).',
    );
  });

  it('tidak menyebut peringatan sebagai kegagalan', () => {
    const progress = check(INITIAL_SOURCING_PROGRESS, 'PASS_WITH_WARNINGS', [
      finding('R3', null, 'WARN'),
    ]);

    expect(describeCompliance(progress)).toBe('check_compliance terakhir: PASS_WITH_WARNINGS.');
    expect(rulesPassed(progress)).toBe(true);
  });

  it('menghitung satu putaran per alokasi ulang yang diperiksa lagi', () => {
    let progress = check(INITIAL_SOURCING_PROGRESS, 'NEEDS_EXCEPTION', FAILING);
    expect(progress.repairRounds).toBe(0);

    progress = check(reallocate(progress), 'NEEDS_EXCEPTION', FAILING);
    expect(progress.repairRounds).toBe(1);
    expect(repairsExhausted(progress)).toBe(false);

    progress = check(reallocate(progress), 'NEEDS_EXCEPTION', FAILING);
    expect(progress.repairRounds).toBe(2);
    expect(repairsExhausted(progress)).toBe(true);
  });

  it('tidak menghitung pemeriksaan ulang atas draf yang sama', () => {
    const first = check(INITIAL_SOURCING_PROGRESS, 'BLOCKED', FAILING);

    expect(check(first, 'BLOCKED', FAILING).repairRounds).toBe(0);
  });

  it('menganggap draf yang berubah sesudah lolos sebagai belum diperiksa', () => {
    const progress = reallocate(check(INITIAL_SOURCING_PROGRESS, 'PASS'));

    expect(rulesPassed(progress)).toBe(false);
    expect(nextStep(progress)).toContain('check_compliance');
  });

  it('membangun keadaan yang sama dari langkah tersimpan', () => {
    const payload = (hasil: unknown): unknown => ({ ok: true, hasil });
    const failed = payload({ verdict: 'BLOCKED', findings: FAILING, truncated: false });
    const step = (toolName: string, result: unknown, isError = false) => ({
      toolName,
      args: {},
      result,
      isError,
    });

    const progress = readSourcingProgress([
      step('check_compliance', failed),
      step('allocate_suppliers', { ok: false, kode: 'QUOTES_INCOMPLETE' }, true),
      step('allocate_suppliers', payload({ status: 'OK' })),
      step('check_compliance', failed),
    ]);

    expect(progress.repairRounds).toBe(1);
    expect(progress.compliance?.verdict).toBe('BLOCKED');
  });
});
