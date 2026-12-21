/**
 * The approval's state machine (ARCHITECTURE.md §5, T-38 decision 7).
 *
 * Written as a table for the same reason `agent/domain/run-state.ts` is: the
 * property worth stating is the one a table can state and a scatter of `if`s
 * cannot — a spent or refused approval never moves again. An approval that
 * went from `CONSUMED` back to `APPROVED` would be an approval a second
 * purchase order could be sent against.
 *
 * Note what is absent. `PENDING` cannot reach `CONSUMED`: the executor's gate
 * is the only consumer, and it requires `APPROVED` first — so "spend a pending
 * approval" is not a transition that exists to be forgotten about. And nothing
 * leads back to `PENDING`: a decision is not retractable (US-2 gives the agent
 * a re-plan, not the approver an undo).
 *
 * Pure module (ARCHITECTURE.md §3).
 */

import type { ApprovalStatus } from '@dapurjaga/shared';

const TRANSITIONS: Readonly<Record<ApprovalStatus, readonly ApprovalStatus[]>> = {
  PENDING: ['APPROVED', 'REJECTED', 'EXPIRED'],
  APPROVED: ['CONSUMED', 'EXPIRED'],
  REJECTED: [],
  EXPIRED: [],
  CONSUMED: [],
};

/** The statuses from which nothing follows. */
export const TERMINAL_APPROVAL_STATUSES: readonly ApprovalStatus[] = [
  'REJECTED',
  'EXPIRED',
  'CONSUMED',
];

export function isTerminalApprovalStatus(status: ApprovalStatus): boolean {
  return TERMINAL_APPROVAL_STATUSES.includes(status);
}

export function canTransitionApproval(from: ApprovalStatus, to: ApprovalStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Raised when something asks for a move the machine does not have. */
export class ApprovalTransitionError extends Error {
  public readonly code = 'APPROVAL_TRANSITION_INVALID';

  public constructor(
    public readonly from: ApprovalStatus,
    public readonly to: ApprovalStatus,
  ) {
    super(`Approval tidak bisa berpindah dari ${from} ke ${to}.`);
    this.name = 'ApprovalTransitionError';
  }
}

/**
 * The next status, or a throw.
 *
 * A throw rather than a boolean, as in the run's machine: a caller that asked
 * for an impossible move has a bug, and carrying on in the old status would
 * hide it behind an approval that merely looks stuck. Every refusal a *user* or
 * a *model* can cause is an `ApprovalError` with its own code long before it
 * gets here; reaching this function with a bad move means this code is wrong.
 */
export function transitionApproval(from: ApprovalStatus, to: ApprovalStatus): ApprovalStatus {
  if (!canTransitionApproval(from, to)) {
    throw new ApprovalTransitionError(from, to);
  }
  return to;
}
