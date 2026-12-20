/**
 * The run's state machine (ARCHITECTURE.md §5).
 *
 * Written as data rather than as `if` statements in the orchestrator, because
 * the interesting property is the one a table can state and a loop cannot: a
 * finished run never moves again. A run that went from COMPLETED back to
 * RUNNING would be a run whose audit trail lies about what happened, and no
 * amount of care in the loop proves it cannot.
 *
 * Pure module (ARCHITECTURE.md §3): no clock, no I/O.
 */

import type { AgentRunStatus } from '@dapurjaga/shared';

/**
 * Which statuses each status may move to.
 *
 * WAITING_APPROVAL, RESUMABLE and EXPIRED are already here although nothing
 * reaches them yet: the gates arrive with T-38, and a machine that grows a new
 * state later is a machine whose existing transitions get re-argued. The edges
 * are from ARCHITECTURE.md §5 as written.
 */
const TRANSITIONS: Readonly<Record<AgentRunStatus, readonly AgentRunStatus[]>> = {
  PLANNING: ['RUNNING', 'FAILED', 'STOPPED'],
  RUNNING: ['WAITING_APPROVAL', 'COMPLETED', 'FAILED', 'STOPPED'],
  WAITING_APPROVAL: ['RESUMABLE', 'EXPIRED', 'FAILED'],
  RESUMABLE: ['RUNNING', 'FAILED', 'STOPPED'],
  COMPLETED: [],
  FAILED: [],
  STOPPED: [],
  EXPIRED: [],
};

/** The statuses from which nothing follows. */
export const TERMINAL_RUN_STATUSES: readonly AgentRunStatus[] = [
  'COMPLETED',
  'FAILED',
  'STOPPED',
  'EXPIRED',
];

export function isTerminalRunStatus(status: AgentRunStatus): boolean {
  return TERMINAL_RUN_STATUSES.includes(status);
}

export function canTransition(from: AgentRunStatus, to: AgentRunStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Raised when something asks for a move the machine does not have. */
export class RunTransitionError extends Error {
  public readonly code = 'RUN_TRANSITION_INVALID';

  public constructor(
    public readonly from: AgentRunStatus,
    public readonly to: AgentRunStatus,
  ) {
    super(`Run tidak bisa berpindah dari ${from} ke ${to}.`);
    this.name = 'RunTransitionError';
  }
}

/**
 * The next status, or a throw.
 *
 * A throw rather than a boolean: an orchestrator that asked for an impossible
 * move has a bug, and carrying on in the old state would hide it behind a run
 * that merely looks stuck.
 */
export function transition(from: AgentRunStatus, to: AgentRunStatus): AgentRunStatus {
  if (!canTransition(from, to)) {
    throw new RunTransitionError(from, to);
  }
  return to;
}
