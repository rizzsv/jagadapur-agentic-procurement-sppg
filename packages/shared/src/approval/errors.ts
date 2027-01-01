/**
 * Every way an approval can be refused, and with which status (BACKEND.md §3).
 *
 * One list, in shared, because the same refusal has to be recognisable in three
 * places: the HTTP body a card reads, the structured error the executor hands
 * back to the model, and the `AuditEvent` that records a gate rejection. Three
 * hand-written vocabularies would drift, and the one that drifted silently
 * would be the audit trail.
 *
 * The statuses are the ones BACKEND.md §3 fixes, and the distinctions are
 * meant: 403 is "you may not", 409 is "the approval is no longer in a state
 * where this is possible", 410 is "it was valid and the twelve hours ran out",
 * and 422 is "the request is well formed but the bytes no longer match".
 *
 * Pure module: Zod only, no HTTP library.
 */

import { z } from 'zod';

export const ApprovalErrorCodeSchema = z.enum([
  /** A gated tool was called with no approval, or one that does not apply. */
  'APPROVAL_REQUIRED',
  /** The run's own requester tried to approve it (maker ≠ checker). */
  'SELF_APPROVAL_FORBIDDEN',
  /** This role is not among `requiredRoles`, or has already decided. */
  'APPROVAL_ROLE_FORBIDDEN',
  /** The gate already resolved: a second decision changes nothing. */
  'APPROVAL_ALREADY_DECIDED',
  /** Already spent by a tool. One approval authorises one action. */
  'APPROVAL_CONSUMED',
  /** Past `expiresAt`. Lazily detected and recorded (decision 7). */
  'APPROVAL_EXPIRED',
  /** The payload moved between the approval and now (ADR-003). */
  'APPROVAL_HASH_MISMATCH',
  /** G1 asked for before `check_compliance` ran over these drafts. */
  'COMPLIANCE_REQUIRED',
  /** Nothing to approve: no draft matched the ids the agent named. */
  'APPROVAL_TARGET_EMPTY',
  /** No builder for that gate yet (G2-G5 arrive with T-42, T-43). */
  'APPROVAL_GATE_UNSUPPORTED',
  /** `request_approval` reached outside an agent run, which cannot happen. */
  'APPROVAL_RUN_REQUIRED',
  /**
   * G1 asked for while the last check said `BLOCKED` (T-42, AI_AGENT.md §3).
   *
   * A blocked draft has a finding no exception can waive, so an approval over
   * it would be a card promising something the rules will refuse anyway. The
   * agent reallocates or substitutes; it does not ask a human to override.
   */
  'APPROVAL_BLOCKED',
  /** A G2 exception named a rule that has none (R2, R3, R4, R9, R10). */
  'RULE_NOT_EXCEPTABLE',
  /** The supplier's account changed, or cannot be verified (G4, BACKEND.md §6). */
  'BANK_ACCOUNT_CHANGED',
  /** The period is locked: nothing in it can be written or decided (T-51). */
  'PERIOD_LOCKED',
  /** G5 asked for with work still open, or before the period has ended. */
  'PERIOD_NOT_CLOSABLE',
]);
export type ApprovalErrorCode = z.infer<typeof ApprovalErrorCodeSchema>;

/**
 * The HTTP status each refusal answers with.
 *
 * Plain numbers rather than Nest's `HttpStatus`, because this module is shared
 * with the browser and must not import a server framework. The numbers are the
 * contract; the mapping to an exception class is the controller's business.
 */
export const APPROVAL_ERROR_STATUS: Readonly<Record<ApprovalErrorCode, number>> = {
  APPROVAL_REQUIRED: 403,
  SELF_APPROVAL_FORBIDDEN: 403,
  APPROVAL_ROLE_FORBIDDEN: 403,
  APPROVAL_ALREADY_DECIDED: 409,
  APPROVAL_CONSUMED: 409,
  APPROVAL_EXPIRED: 410,
  APPROVAL_HASH_MISMATCH: 422,
  COMPLIANCE_REQUIRED: 422,
  APPROVAL_TARGET_EMPTY: 422,
  APPROVAL_GATE_UNSUPPORTED: 422,
  APPROVAL_RUN_REQUIRED: 422,
  APPROVAL_BLOCKED: 422,
  RULE_NOT_EXCEPTABLE: 422,
  BANK_ACCOUNT_CHANGED: 422,
  PERIOD_LOCKED: 409,
  PERIOD_NOT_CLOSABLE: 422,
};
