/**
 * What a run still owes when the model tries to close it (KAN-28, T-39).
 *
 * Pure module.
 */

import type { AgentPhase, RunStopCode, ToolName } from '@dapurjaga/shared';

import { isClosingRun, lockPeriodInstruction } from './close-run.js';
import { proposeReturnInstruction, readClaimTargets } from './claim-run.js';
import type { RunView } from './llm-port.js';
import { matchArgs, readMatchTargets } from './match-run.js';
import { readPaymentTargets, schedulePaymentInstruction } from './payment-run.js';
import { describeCompliance, nextStep, ordersQueued } from './sourcing-progress.js';

/** The phase a run works in, which decides the tools its model is given. */
export function workingPhase(run: Pick<RunView, 'gate' | 'goal'>): AgentPhase {
  if (isClosingRun(run.goal)) {
    return 'CLOSE';
  }
  if (readSettlement(run.goal) !== null || readMatchTargets(run.goal) !== null) {
    return 'SETTLE';
  }
  return run.gate === 'APPROVED' ? 'EXECUTE' : 'SOURCE';
}

export interface OpenWork {
  /** The code the run stops with when reminding did not help. */
  code: RunStopCode;
  /** What the model closed the run without doing, for the stop reason. */
  undone: string;
  /** The same for the reminder. */
  problem: string;
  state: string;
  next: string;
}

/** The work left before this run may close, or null when there is none. */
export function findOpenWork(
  run: Pick<RunView, 'gate' | 'goal' | 'approvalId' | 'lastCall' | 'sourcing'>,
): OpenWork | null {
  if (isClosingRun(run.goal)) {
    return findOpenClosing(run);
  }
  const settlement = readSettlement(run.goal);
  if (settlement !== null) {
    return findOpenSettlement(run, settlement);
  }
  const matching = readMatchTargets(run.goal);
  if (matching !== null) {
    return findOpenMatching(run, matching);
  }
  const { gate, approvalId, lastCall, sourcing } = run;
  if (gate !== 'APPROVED' || approvalId === null) {
    return {
      code: 'APPROVAL_NOT_REQUESTED',
      undone: 'tanpa meminta G1',
      problem: 'G1 belum diminta untuk draf yang sekarang.',
      state: describeCompliance(sourcing),
      next: nextStep(sourcing),
    };
  }
  if (ordersQueued(sourcing)) {
    return null;
  }
  return {
    code: 'ORDERS_NOT_SENT',
    undone: 'tanpa mengirim PO yang sudah disetujui',
    problem: 'G1 sudah disetujui, tetapi PO belum dikirim.',
    state:
      lastCall?.toolName === 'send_purchase_orders' && lastCall.errorCode !== null
        ? `Pengiriman terakhir ditolak: ${lastCall.errorCode}. ${lastCall.errorMessage ?? ''}`.trim()
        : 'send_purchase_orders belum berhasil dijalankan.',
    next: sendOrdersInstruction(approvalId),
  };
}

function findOpenClosing({
  gate,
  approvalId,
  lastCall,
  sourcing,
}: Pick<RunView, 'gate' | 'approvalId' | 'lastCall' | 'sourcing'>): OpenWork | null {
  const done = (tool: ToolName): boolean => sourcing.completedTools.includes(tool);
  const lastError = describeLastError(lastCall);
  if (gate !== 'APPROVED' || approvalId === null) {
    const drafted = done('draft_period_report');
    return {
      code: 'APPROVAL_NOT_REQUESTED',
      undone: 'tanpa meminta G5',
      problem: drafted ? 'G5 belum diminta untuk laporan ini.' : 'Laporan periode belum disusun.',
      state:
        lastError ??
        `${drafted ? 'request_approval' : 'draft_period_report'} belum berhasil dijalankan.`,
      next: drafted
        ? 'Panggil request_approval dengan gate G5, tanpa targetIds.'
        : 'Panggil draft_period_report tanpa argumen.',
    };
  }
  return done('lock_period')
    ? null
    : {
        code: 'PERIOD_NOT_LOCKED',
        undone: 'tanpa mengunci periode yang sudah disetujui',
        problem: 'G5 sudah disetujui, tetapi periode belum dikunci.',
        state: lastError ?? 'lock_period belum berhasil dijalankan.',
        next: lockPeriodInstruction(approvalId),
      };
}

function findOpenMatching(
  { lastCall, sourcing }: Pick<RunView, 'lastCall' | 'sourcing'>,
  targets: readonly string[],
): OpenWork | null {
  if (sourcing.completedTools.includes('match_invoice')) {
    return null;
  }
  return {
    code: 'INVOICES_NOT_MATCHED',
    undone: 'tanpa mencocokkan tagihan',
    problem: 'Tagihan belum dicocokkan.',
    state: describeLastError(lastCall) ?? 'match_invoice belum berhasil dijalankan.',
    next: `Panggil match_invoice dengan argumen ${JSON.stringify(matchArgs(targets))}.`,
  };
}

function describeLastError(lastCall: RunView['lastCall']): string | null {
  return lastCall !== null && lastCall.errorCode !== null
    ? `Panggilan terakhir ditolak: ${lastCall.errorCode}. ${lastCall.errorMessage ?? ''}`.trim()
    : null;
}

/** What a run that pays or claims has to get done, in its own words. */
interface Settlement {
  gate: 'G3' | 'G4';
  targets: readonly string[];
  tool: 'propose_return' | 'schedule_payment';
  code: RunStopCode;
  notAsked: string;
  undone: string;
  problem: string;
  next: (approvalId: string) => string;
}

function readSettlement(goal: string): Settlement | null {
  const claimed = readClaimTargets(goal);
  if (claimed !== null) {
    return {
      gate: 'G3',
      targets: claimed,
      tool: 'propose_return',
      code: 'CLAIM_NOT_QUEUED',
      notAsked: 'G3 belum diminta untuk PO ini.',
      undone: 'tanpa mengajukan klaim yang sudah disetujui',
      problem: 'G3 sudah disetujui, tetapi klaim belum diantrekan.',
      next: proposeReturnInstruction,
    };
  }
  const payable = readPaymentTargets(goal);
  return payable === null
    ? null
    : {
        gate: 'G4',
        targets: payable,
        tool: 'schedule_payment',
        code: 'PAYMENT_NOT_SCHEDULED',
        notAsked: 'G4 belum diminta untuk tagihan ini.',
        undone: 'tanpa menjadwalkan pembayaran yang sudah disetujui',
        problem: 'G4 sudah disetujui, tetapi pembayaran belum dijadwalkan.',
        next: schedulePaymentInstruction,
      };
}

function findOpenSettlement(
  run: Pick<RunView, 'gate' | 'approvalId' | 'lastCall' | 'sourcing'>,
  settlement: Settlement,
): OpenWork | null {
  const { gate, approvalId, lastCall, sourcing } = run;
  const { tool, code, undone, problem } = settlement;
  const lastError = describeLastError(lastCall);
  if (gate !== 'APPROVED' || approvalId === null) {
    return {
      code: 'APPROVAL_NOT_REQUESTED',
      undone: `tanpa meminta ${settlement.gate}`,
      problem: settlement.notAsked,
      state: lastError ?? 'request_approval belum berhasil dijalankan.',
      next: `Panggil request_approval dengan gate ${settlement.gate} dan targetIds ${settlement.targets.join(', ')}.`,
    };
  }
  if (sourcing.completedTools.includes(tool)) {
    return null;
  }
  return {
    code,
    undone,
    problem,
    state: lastError ?? `${tool} belum berhasil dijalankan.`,
    next: settlement.next(approvalId),
  };
}

export function sendOrdersInstruction(approvalId: string): string {
  return `Panggil send_purchase_orders dengan approvalId ${approvalId}, tanpa targetIds.`;
}
