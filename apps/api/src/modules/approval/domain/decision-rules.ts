/**
 * Who may decide, and when a gate has actually opened (T-38 decision 2 and 6).
 *
 * All of it pure, because all of it is the part worth testing exhaustively: the
 * maker-checker rule, the role check, and G4's two approvers are the controls
 * SECURITY.md §1 claims, and a control that only exists inside a service method
 * is a control nobody can enumerate.
 *
 * The functions here decide; the service does the I/O and the audit write.
 *
 * Pure module (ARCHITECTURE.md §3).
 */

import type { ApprovalDecisionType, ApprovalStatus, UserRole } from '@dapurjaga/shared';

import { ApprovalError } from './errors.js';

/** One decision already on the record. */
export interface RecordedDecision {
  userId: string;
  role: UserRole;
  decision: ApprovalDecisionType;
}

/** What `assertCanDecide` needs to know about the approval and the caller. */
export interface DecisionAttempt {
  approval: {
    id: string;
    status: ApprovalStatus;
    createdById: string;
    requiredRoles: readonly UserRole[];
  };
  decider: { userId: string; role: UserRole };
  existing: readonly RecordedDecision[];
}

/**
 * Whether this person may decide this approval at all.
 *
 * The order of the checks is deliberate: status first, then maker-checker, then
 * role. A spent or refused approval is refused to everybody with the same
 * message, so the queue cannot be used to find out who created a run. Among the
 * two that are about the caller, self-approval is answered first because it is
 * the more specific fact — Rina holds `PENGAWAS_KEUANGAN` and is not in G1's
 * `requiredRoles` either, and `APPROVAL_ROLE_FORBIDDEN` would have hidden the
 * control SECURITY.md promises behind a generic one (US-2, "Login Rina tidak
 * bisa setujui G1 miliknya").
 */
export function assertCanDecide(attempt: DecisionAttempt): void {
  const { approval, decider } = attempt;

  assertDecidable(approval);

  if (decider.userId === approval.createdById) {
    throw new ApprovalError(
      'SELF_APPROVAL_FORBIDDEN',
      'Pembuat permintaan tidak boleh menyetujui atau menolaknya sendiri.',
      { approvalId: approval.id },
    );
  }

  if (!approval.requiredRoles.includes(decider.role)) {
    throw new ApprovalError(
      'APPROVAL_ROLE_FORBIDDEN',
      `Gerbang ini diputuskan oleh ${approval.requiredRoles.join(' dan ')}, bukan ${decider.role}.`,
      { approvalId: approval.id, role: decider.role },
    );
  }

  if (attempt.existing.some((recorded) => recorded.userId === decider.userId)) {
    throw new ApprovalError('APPROVAL_ALREADY_DECIDED', 'Anda sudah memutuskan approval ini.', {
      approvalId: approval.id,
    });
  }
}

/**
 * The status half of the check, also used by the executor's gate.
 *
 * `CONSUMED` answers 409 and not 403 on purpose: the caller's authority was
 * fine, the approval is simply spent, and telling them to get permission would
 * send them to the wrong place.
 */
export function assertDecidable(approval: { id: string; status: ApprovalStatus }): void {
  if (approval.status === 'CONSUMED') {
    throw new ApprovalError('APPROVAL_CONSUMED', 'Approval ini sudah dipakai untuk satu aksi.', {
      approvalId: approval.id,
    });
  }
  if (approval.status === 'EXPIRED') {
    throw new ApprovalError('APPROVAL_EXPIRED', 'Approval ini sudah kedaluwarsa.', {
      approvalId: approval.id,
    });
  }
  if (approval.status !== 'PENDING') {
    throw new ApprovalError(
      'APPROVAL_ALREADY_DECIDED',
      `Approval ini sudah diputuskan: ${approval.status}.`,
      { approvalId: approval.id },
    );
  }
}

/**
 * What the decisions so far add up to (decision 2).
 *
 *  - One REJECT settles it. A gate is a veto, not a vote: the point of asking
 *    two people about a payment is that either of them can stop it.
 *  - APPROVED needs one APPROVE from each required role, from distinct people.
 *    For G1 that is one signature; for G4 it is the Kepala SPPG *and* the
 *    Mitra, which is why the required roles are a list and not a count.
 *  - Anything else is still PENDING, including G4 with one of two signatures.
 *
 * The distinct-people check is belt and braces: `ApprovalDecision` has a unique
 * index on `(approvalId, userId)`, so one person cannot be two rows. It is
 * written out anyway because this function is the readable statement of the
 * rule, and a reader should not have to go and look at a migration to find out
 * whether one human can hold both of G4's roles.
 */
export function resolveApprovalStatus(input: {
  requiredRoles: readonly UserRole[];
  decisions: readonly RecordedDecision[];
}): ApprovalStatus {
  if (input.decisions.some((decision) => decision.decision === 'REJECT')) {
    return 'REJECTED';
  }

  const approvals = input.decisions.filter((decision) => decision.decision === 'APPROVE');
  const distinctApprovers = new Set(approvals.map((decision) => decision.userId));
  const everyRoleSigned = input.requiredRoles.every((role) =>
    approvals.some((decision) => decision.role === role),
  );

  return everyRoleSigned && distinctApprovers.size >= input.requiredRoles.length
    ? 'APPROVED'
    : 'PENDING';
}

/** Roles that still owe a signature, for the card and the decision response. */
export function awaitingRoles(input: {
  requiredRoles: readonly UserRole[];
  decisions: readonly RecordedDecision[];
}): UserRole[] {
  const signed = new Set(
    input.decisions
      .filter((decision) => decision.decision === 'APPROVE')
      .map((decision) => decision.role),
  );
  return input.requiredRoles.filter((role) => !signed.has(role));
}
