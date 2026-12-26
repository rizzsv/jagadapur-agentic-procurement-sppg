import { describe, expect, it } from '@jest/globals';

import {
  describeCompliance,
  INITIAL_SOURCING_PROGRESS,
  nextStep,
  observeSourcing,
  readSourcingProgress,
  repairGuidance,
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

  it('tidak menganggap pemeriksaan sebagian draf sebagai kelulusan', () => {
    // G1 covers every draft of the period; a clean subset says nothing about
    // the rest, and would otherwise be a way around the failing ones.
    const partial = (progress: SourcingProgress, verdict: string, poDraftIds: string[]) =>
      observeSourcing(progress, {
        toolName: 'check_compliance',
        args: { phase: 'SOURCE', poDraftIds },
        data: { verdict, findings: FAILING, truncated: false },
      });

    const drafted = reallocate(INITIAL_SOURCING_PROGRESS);
    expect(rulesPassed(partial(drafted, 'PASS', ['po-1']))).toBe(false);
    expect(rulesPassed(partial(drafted, 'PASS', []))).toBe(false);

    const failed = check(drafted, 'BLOCKED', FAILING);
    expect(partial(failed, 'PASS', ['po-1'])).toEqual(failed);
    // A failure in part of the plan is still a failure of the plan.
    expect(rulesPassed(partial(check(drafted, 'PASS'), 'BLOCKED', ['po-1']))).toBe(false);
  });

  it('menganggap draf yang berubah sesudah lolos sebagai belum diperiksa', () => {
    const progress = reallocate(check(INITIAL_SOURCING_PROGRESS, 'PASS'));

    expect(rulesPassed(progress)).toBe(false);
    expect(nextStep(progress)).toContain('check_compliance');
  });

  it('melarang RFQ ulang dan menyebut phase persis seperti yang diterima skema', () => {
    const guidance = repairGuidance(check(INITIAL_SOURCING_PROGRESS, 'NEEDS_EXCEPTION', FAILING));

    expect(guidance).toContain('Jangan panggil request_quotes lagi');
    expect(guidance).toContain('phase "SOURCE"');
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
