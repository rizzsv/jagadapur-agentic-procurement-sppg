/**
 * Sourcing decided by rules instead of a model, for `AGENT_MODE=manual`
 * (KAN-43 decision 6).
 *
 * The demo's way through when Gemini cannot be reached. It walks the order of
 * work the prompt asks a model for, and reads what to do next out of
 * `SourcingProgress`, which is built from tool results. It never improvises: a
 * tool that fails or a rule that does not pass ends the run with the reason.
 *
 * Pure module: no clock, no I/O.
 */

import {
  REQUEST_QUOTES_INGREDIENT_LIMIT,
  type RunStopCode,
  type ToolName,
} from '@dapurjaga/shared';

import { isClosingRun } from './close-run.js';
import { readClaimTargets } from './claim-run.js';
import { findOpenWork } from './closing.js';
import type { RunView } from './llm-port.js';
import { matchArgs, readMatchTargets } from './match-run.js';
import { readPaymentTargets } from './payment-run.js';
import { describeCompliance, rulesPassed } from './sourcing-progress.js';

export type NextMove =
  | { kind: 'call'; name: ToolName; args: Record<string, unknown> }
  | { kind: 'text'; text: string }
  | { kind: 'stop'; code: RunStopCode | null; reason: string };

/** The dates a run is about: the request's own, else the ones in its goal. */
export function resolveServiceDates(
  run: Pick<RunView, 'goal' | 'serviceDates'>,
): readonly string[] | null {
  return run.serviceDates.length > 0 ? run.serviceDates : readGoalDates(run.goal);
}

export const UNCLEAR_DATES: NextMove = {
  kind: 'stop',
  code: null,
  reason:
    'Mode manual tidak menebak tanggal dari kalimat. Tulis tiap hari lengkap, misalnya "4 Januari 2027", atau isi serviceDates.',
};

/** The same for a run that pays (T-43). */
export function buildPaymentPlan(targets: readonly string[]): string {
  return JSON.stringify({
    steps: [
      { id: 's1', tujuan: `Minta G4 untuk ${targets.join(', ')}`, tool: 'request_approval' },
      { id: 's2', tujuan: 'Jadwalkan pembayaran yang disetujui', tool: 'schedule_payment' },
    ],
  });
}

/** And for a run that claims (T-49). */
export function buildClaimPlan(targets: readonly string[]): string {
  return JSON.stringify({
    steps: [
      { id: 's1', tujuan: `Minta G3 untuk ${targets.join(', ')}`, tool: 'request_approval' },
      { id: 's2', tujuan: 'Ajukan klaim yang disetujui ke pemasok', tool: 'propose_return' },
    ],
  });
}

/** And for a run that matches bills (T-50). */
export function buildMatchPlan(targets: readonly string[]): string {
  const which = targets.length === 0 ? 'semua tagihan yang belum cocok' : targets.join(', ');
  return JSON.stringify({
    steps: [{ id: 's1', tujuan: `Cocokkan ${which}`, tool: 'match_invoice' }],
  });
}

/** And for a run that closes a period (T-51). */
export function buildClosePlan(): string {
  return JSON.stringify({
    steps: [
      { id: 's1', tujuan: 'Susun laporan periode', tool: 'draft_period_report' },
      { id: 's2', tujuan: 'Minta G5 untuk mengunci laporan itu', tool: 'request_approval' },
      { id: 's3', tujuan: 'Kunci periode yang disetujui', tool: 'lock_period' },
    ],
  });
}

/** The plan, as the JSON a model would have written. */
export function buildTemplatePlan(serviceDates: readonly string[]): string {
  const days = serviceDates.length === 0 ? 'seluruh periode aktif' : serviceDates.join(', ');
  const steps: readonly [tool: ToolName, tujuan: string][] = [
    ['get_menu_plan', `Lihat menu dan porsi untuk ${days}`],
    ['compute_requirements', 'Hitung kebutuhan bahan dari menu itu'],
    ['get_inventory', 'Periksa stok yang ada'],
    ['request_quotes', 'Minta penawaran untuk semua bahan yang kurang'],
    ['collect_quotes', 'Baca penawaran yang masuk'],
    ['allocate_suppliers', 'Bagi kebutuhan ke pemasok'],
    ['check_compliance', 'Periksa aturan atas draf PO'],
    ['request_approval', 'Minta persetujuan G1 sebelum PO dikirim'],
    ['send_purchase_orders', 'Kirim PO yang disetujui ke pemasok'],
  ];
  return JSON.stringify({
    steps: steps.map(([tool, tujuan], index) => ({ id: `s${String(index + 1)}`, tujuan, tool })),
  });
}

/** The tool that acts on this run's approval, and what is true once it has. */
function deliveryOf(goal: string): { tool: ToolName; done: string } {
  if (isClosingRun(goal)) {
    return { tool: 'lock_period', done: 'Laporan periode selesai.' };
  }
  if (readClaimTargets(goal) !== null) {
    return {
      tool: 'propose_return',
      done: 'Klaim yang disetujui sudah masuk antrean kirim ke pemasok.',
    };
  }
  return readPaymentTargets(goal) !== null
    ? { tool: 'schedule_payment', done: 'Pembayaran yang disetujui sudah masuk antrean.' }
    : {
        tool: 'send_purchase_orders',
        done: 'PO yang disetujui sudah masuk antrean kirim ke pemasok.',
      };
}

/**
 * What a run without a model does once a human has decided its gate, or null when
 * nobody has. Shared with `replay`: a recording ends where the gate opened.
 */
export function moveAfterGate(run: RunView): NextMove | null {
  if (run.gate === 'APPROVED') {
    const { tool, done } = deliveryOf(run.goal);
    const open = findOpenWork(run);
    if (open === null) {
      return { kind: 'text', text: done };
    }
    // `lastCall` starts empty on a resume, so an error here is this phase's.
    return run.lastCall === null
      ? call(tool, { approvalId: run.approvalId })
      : { kind: 'stop', code: open.code, reason: `${open.problem} ${open.state}` };
  }
  if (run.gate === 'REJECTED') {
    return {
      kind: 'stop',
      code: 'APPROVAL_REJECTED',
      reason:
        'Persetujuan ditolak. Mode tanpa model tidak bisa menyusun ulang belanja dari alasan penolakan; mulai run baru.',
    };
  }
  return null;
}

/** The next move of the acting phase. */
export function decideNextMove(run: RunView): NextMove {
  const afterGate = moveAfterGate(run);
  if (afterGate !== null) {
    return afterGate;
  }
  const { lastCall, sourcing } = run;
  const payable = readPaymentTargets(run.goal);
  if (
    payable !== null &&
    lastCall?.toolName === 'request_approval' &&
    lastCall.errorCode === 'APPROVAL_TARGET_EMPTY' &&
    !sourcing.completedTools.includes('match_invoice')
  ) {
    // Most likely a bill nobody has matched yet. Tried once, then G4 decides.
    return call('match_invoice', matchArgs(payable));
  }
  if (lastCall !== null && lastCall.errorCode !== null) {
    return stop(
      `Mode manual berhenti di langkah #${String(lastCall.sequence)} ${lastCall.toolName}: ${lastCall.errorCode}. ${lastCall.errorMessage ?? ''}`.trim(),
    );
  }
  if (isClosingRun(run.goal)) {
    return sourcing.completedTools.includes('draft_period_report')
      ? call('request_approval', {
          gate: 'G5',
          reason: 'Periode sudah berakhir dan semua tagihannya beres. Laporannya siap dikunci.',
        })
      : call('draft_period_report', {});
  }
  const matching = readMatchTargets(run.goal);
  if (matching !== null) {
    return sourcing.completedTools.includes('match_invoice')
      ? { kind: 'text', text: 'Pencocokan tagihan selesai.' }
      : call('match_invoice', matchArgs(matching));
  }
  const claimed = readClaimTargets(run.goal);
  if (claimed !== null) {
    return call('request_approval', {
      gate: 'G3',
      targetIds: claimed,
      reason: 'Barang yang diterima kurang atau rusak dibanding PO, di atas toleransi.',
    });
  }
  if (payable !== null) {
    return call('request_approval', {
      gate: 'G4',
      targetIds: payable,
      reason: 'Tagihan sudah cocok dengan barang yang diterima dan menunggu persetujuan bayar.',
    });
  }
  const dates = resolveServiceDates(run);
  if (dates === null) {
    return UNCLEAR_DATES;
  }

  const byDate = dates.length === 0 ? {} : { serviceDates: [...dates] };
  const done = (tool: ToolName): boolean => sourcing.completedTools.includes(tool);

  if (!done('get_menu_plan')) {
    const sorted = [...dates].sort();
    const range = sorted.length === 0 ? {} : { startDate: sorted[0], endDate: sorted.at(-1) };
    return call('get_menu_plan', range);
  }
  if (sourcing.shortfall === null) {
    return done('compute_requirements')
      ? stop('Hasil compute_requirements tidak terbaca.')
      : call('compute_requirements', byDate);
  }
  if (sourcing.shortfall.truncated) {
    return stop('Daftar kebutuhan terpotong, jadi tidak semua bahan bisa ditanyakan ke pemasok.');
  }
  if (!done('get_inventory')) {
    return call('get_inventory', {});
  }
  if (sourcing.shortfall.ingredientCodes.length === 0) {
    return stop('Tidak ada bahan yang kurang, jadi tidak ada yang perlu dibeli.');
  }
  const unasked = sourcing.shortfall.ingredientCodes.filter(
    (code) => !sourcing.askedCodes.includes(code),
  );
  if (unasked.length > 0) {
    return call('request_quotes', {
      ingredientCodes: unasked.slice(0, REQUEST_QUOTES_INGREDIENT_LIMIT),
    });
  }
  if (!done('collect_quotes')) {
    return call('collect_quotes', {});
  }
  if (!done('allocate_suppliers')) {
    return call('allocate_suppliers', byDate);
  }
  if (sourcing.allocationStatus === 'INFEASIBLE') {
    return stop(
      'Penawaran yang masuk tidak cukup untuk dibagi menurut aturan (allocate_suppliers: INFEASIBLE).',
    );
  }
  if (sourcing.compliance?.verdict === 'NEEDS_EXCEPTION' && !sourcing.draftsChanged) {
    return call('request_approval', {
      gate: 'G2',
      reason: (
        'Mohon pengecualian untuk mempertahankan alokasi agar kebutuhan layanan terpenuhi. ' +
        describeCompliance(sourcing)
      ).slice(0, 500),
    });
  }
  if (!rulesPassed(sourcing)) {
    return call('check_compliance', { phase: 'SOURCE' });
  }
  return call('request_approval', {
    gate: 'G1',
    reason: 'Draf PO sudah lolos check_compliance dan menunggu persetujuan sebelum dikirim.',
  });
}

function call(name: ToolName, args: Record<string, unknown>): NextMove {
  return { kind: 'call', name, args };
}

function stop(reason: string): NextMove {
  return { kind: 'stop', code: null, reason };
}

// ------------------------------------------------------------- goal dates

const MONTHS = [
  'januari',
  'februari',
  'maret',
  'april',
  'mei',
  'juni',
  'juli',
  'agustus',
  'september',
  'oktober',
  'november',
  'desember',
];
const MONTH_NAMES = MONTHS.join('|');
const FULL_DATE = new RegExp(
  `(\\d{4})-(\\d{2})-(\\d{2})|(\\d{1,2})\\s+(${MONTH_NAMES})\\s+(\\d{4})`,
  'giu',
);
/** A day joined to the date after it: "4-6 Januari", "4 dan 5 Januari". */
const JOINED_DAYS = new RegExp(
  `(?<![\\d-])\\d{1,2}\\s*(?:-|–|,|/|&|dan|sampai|hingga|s/d|s\\.d\\.)\\s*\\d{1,2}\\s+(?:${MONTH_NAMES})`,
  'iu',
);
const RANGE_WORDS = /sampai|hingga|s\/d|s\.d\.|\d\s*–\s*\d|\d\s+-\s+\d/iu;
/** Whatever still looks like a date once the full ones are taken out. */
const LEFTOVER_DATE = new RegExp(`\\b(?:${MONTH_NAMES})\\b`, 'iu');

/**
 * The days a goal names in full, an empty list when it names none, or null when
 * it names some in a way this cannot read for certain.
 *
 * Only whole dates are read. A guess would show up as an order for the wrong
 * days, which is worse than asking for the date again.
 */
export function readGoalDates(goal: string): string[] | null {
  const matches = [...goal.matchAll(FULL_DATE)];
  if (
    LEFTOVER_DATE.test(goal.replaceAll(FULL_DATE, '')) ||
    (matches.length > 0 && (RANGE_WORDS.test(goal) || JOINED_DAYS.test(goal)))
  ) {
    return null;
  }

  const dates: string[] = [];
  for (const [, isoYear, isoMonth, isoDay, day, month, year] of matches) {
    const date = [
      isoYear ?? year ?? '',
      isoMonth ?? String(MONTHS.indexOf((month ?? '').toLowerCase()) + 1).padStart(2, '0'),
      isoDay ?? (day ?? '').padStart(2, '0'),
    ].join('-');
    if (!isCalendarDate(date)) {
      return null;
    }
    dates.push(date);
  }
  return [...new Set(dates)].sort();
}

function isCalendarDate(date: string): boolean {
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(date);
}
