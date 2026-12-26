/**
 * What a run still owes when the model tries to close it (KAN-28, T-39).
 *
 * Pure module.
 */

import type { AgentPhase, RunStopCode } from '@dapurjaga/shared';

import type { RunView } from './llm-port.js';
import { describeCompliance, nextStep, ordersQueued } from './sourcing-progress.js';

/** The phase a run works in, which decides the tools its model is given. */
export function workingPhase(run: Pick<RunView, 'gate'>): AgentPhase {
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
  run: Pick<RunView, 'gate' | 'approvalId' | 'lastCall' | 'sourcing'>,
): OpenWork | null {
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

export function sendOrdersInstruction(approvalId: string): string {
  return `Panggil send_purchase_orders dengan approvalId ${approvalId}, tanpa targetIds.`;
}
