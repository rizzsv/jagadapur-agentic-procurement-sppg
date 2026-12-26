/**
 * The approval endpoints' request and response shapes (T-38 decision 9).
 *
 * In shared because the approval card (T-44) is written by somebody else: a
 * contract that lives in the API is a contract the front end has to guess at.
 * Each response is parsed against its schema on the way out, so a field renamed
 * here fails a test instead of a demo.
 *
 * What is deliberately absent from every shape below: the payload of an
 * approval in the *list* (the queue needs a line of text and a hash, not
 * fifteen orders), and anything resembling a bank account (SECURITY.md).
 *
 * Pure module: Zod only.
 */

import { z } from 'zod';

import { ApprovalGateSchema, ApprovalStatusSchema, UserRoleSchema } from '../enums.js';
import { ComplianceVerdictSchema, RuleCodeSchema } from '../rules/rule-result.js';

import { ApprovalDecisionTypeSchema } from './gate.js';
import { ApprovalViewPayloadSchema } from './payload.js';

/** A decision already recorded against an approval. */
export const ApprovalDecisionViewSchema = z.strictObject({
  userId: z.string().min(1),
  role: UserRoleSchema,
  decision: ApprovalDecisionTypeSchema,
  reason: z.string().nullable(),
  /**
   * The hash the decider's screen was showing.
   *
   * Recorded and served because it is the evidence behind "they approved
   * *this*": the approval's own `payloadHash` is what the server holds, and the
   * two being equal is what the decision endpoint enforced at the time.
   */
  payloadHashSeen: z.string().length(64),
  createdAt: z.iso.datetime(),
});
export type ApprovalDecisionView = z.infer<typeof ApprovalDecisionViewSchema>;

/** One row of the approver's queue. */
export const ApprovalSummaryViewSchema = z.strictObject({
  id: z.string().min(1),
  runId: z.string().min(1),
  gate: ApprovalGateSchema,
  status: ApprovalStatusSchema,
  /** The card's title, e.g. `G1 · Kirim 15 PO, total Rp27.612.000`. */
  summary: z.string().min(1).max(200),
  payloadHash: z.string().length(64),
  requiredRoles: z.array(UserRoleSchema).min(1),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  decidedAt: z.iso.datetime().nullable(),
});
export type ApprovalSummaryView = z.infer<typeof ApprovalSummaryViewSchema>;

export const ApprovalListSchema = z.strictObject({
  data: z.array(ApprovalSummaryViewSchema),
  /** Pagination is not implemented: a queue of pending gates is small. */
  nextCursor: z.null(),
});
export type ApprovalList = z.infer<typeof ApprovalListSchema>;

/**
 * What the last rule check over these drafts said (FRONTEND.md §5.4).
 *
 * Read from the run's `COMPLIANCE_CHECKED` audit event, which is the verdict
 * that actually governed the run — not a fresh evaluation, which would answer
 * with today's rule parameters and could differ from what the agent acted on
 * (BACKEND.md, dashboard `lastRun.complianceVerdict`, same reasoning).
 *
 * Rule *codes* rather than whole `RuleResult`s, because codes are what that
 * event carries. The full findings of a waived rule belong to the G2 payload,
 * where the approver signs them (T-42).
 */
export const ApprovalContextSchema = z.strictObject({
  complianceVerdict: ComplianceVerdictSchema.nullable(),
  failedRuleCodes: z.array(RuleCodeSchema),
  /** When that check ran, so the card can say how fresh the verdict is. */
  checkedAt: z.iso.datetime().nullable(),
});
export type ApprovalContext = z.infer<typeof ApprovalContextSchema>;

export const ApprovalDetailSchema = ApprovalSummaryViewSchema.extend({
  /** Why the agent is asking, in its own words (FRONTEND.md §5.4). */
  agentReason: z.string().min(1),
  payload: ApprovalViewPayloadSchema,
  decisions: z.array(ApprovalDecisionViewSchema),
  context: ApprovalContextSchema,
  consumedAt: z.iso.datetime().nullable(),
  /** Which tool spent it, once one has (BACKEND.md §5.5). */
  consumedByTool: z.string().nullable(),
});
export type ApprovalDetail = z.infer<typeof ApprovalDetailSchema>;

/** The minimum reason length a rejection must carry (US-2). */
export const REJECTION_REASON_MIN_LENGTH = 5;

/**
 * What the card sends back.
 *
 * `payloadHash` is required, not optional: the whole of ADR-003 is that the
 * decision names the bytes the human read, so a client that could omit it
 * would be a client that approves whatever the server happens to hold now.
 *
 * A rejection must carry a reason, enforced here rather than in the service:
 * the agent uses that reason as its new constraint when it re-plans (US-2), so
 * "no" with nothing attached is a dead end for both the human and the agent.
 */
export const ApprovalDecisionRequestSchema = z
  .strictObject({
    decision: ApprovalDecisionTypeSchema,
    payloadHash: z.string().length(64, 'payloadHash harus 64 karakter heksadesimal'),
    reason: z.string().trim().max(500).optional(),
  })
  .refine(
    (body) =>
      body.decision === 'APPROVE' ||
      (body.reason !== undefined && body.reason.length >= REJECTION_REASON_MIN_LENGTH),
    {
      error: 'Penolakan wajib menyertakan alasan, minimal 5 karakter',
      path: ['reason'],
    },
  );
export type ApprovalDecisionRequest = z.infer<typeof ApprovalDecisionRequestSchema>;

export const ApprovalDecisionResponseSchema = z.strictObject({
  approvalId: z.string().min(1),
  status: ApprovalStatusSchema,
  decidedAt: z.iso.datetime().nullable(),
  /** How many more roles still have to decide. Zero once the gate resolved. */
  awaitingRoles: z.array(UserRoleSchema),
  /** Where the run went, so the panel can reopen the stream (decision 6). */
  runStatus: z.string().min(1),
});
export type ApprovalDecisionResponse = z.infer<typeof ApprovalDecisionResponseSchema>;

/** `?status=` on the queue. Only the pending queue has a reader so far. */
export const ApprovalQuerySchema = z.strictObject({
  status: ApprovalStatusSchema.default('PENDING'),
});
export type ApprovalQuery = z.infer<typeof ApprovalQuerySchema>;
