/**
 * Every action name the trail may carry (T-34 decision 7, BACKEND.md §1).
 *
 * A closed list rather than free text, because the audit page groups and
 * filters by it and a typo would silently create a category of one. A new
 * action is a line here and a line in BACKEND.md's table, which is the review
 * this list exists to force.
 */

import { z } from 'zod';

export const AuditActionSchema = z.enum([
  // The run's own lifecycle (T-32).
  'AGENT_RUN_STARTED',
  'AGENT_PLAN_CREATED',
  'AGENT_TOOL_CALLED',
  'AGENT_RUN_COMPLETED',
  'AGENT_RUN_FAILED',
  'AGENT_RUN_STOPPED',
  // The writes the tools make (T-28, T-29, T-31).
  'RFQ_DISPATCHED',
  'PO_DRAFTS_CREATED',
  'COMPLIANCE_CHECKED',
  // A purchase order leaving the building (T-39): queued inside the gate's
  // transaction, then acknowledged by the supplier or given up on.
  'PO_QUEUED',
  'PO_SENT',
  'PO_SEND_FAILED',
  // A payment (T-43): queued inside the gate's transaction, then accepted or
  // refused by the payment rail. `PAYMENT_BLOCKED` is this system holding it.
  'PAYMENT_QUEUED',
  'PAYMENT_SENT',
  'PAYMENT_FAILED',
  'PAYMENT_BLOCKED',
  // A supplier claim (T-49): queued inside the gate's transaction, then
  // accepted by the supplier's portal or given up on.
  'SUPPLIER_CLAIM_QUEUED',
  'SUPPLIER_CLAIM_SENT',
  'SUPPLIER_CLAIM_FAILED',
  // A supplier's bill (T-50): typed in by a person, then matched by the agent
  // or by a person against its order and what arrived.
  'INVOICE_RECORDED',
  'INVOICE_MATCHED',
  'INVOICE_DISPUTED',
  // Closing a period (T-51): the report drafted, then the period locked inside
  // G5's transaction.
  'PERIOD_REPORT_DRAFTED',
  'PERIOD_LOCKED',
  // The approval gate (T-38). `APPROVAL_DECIDED` is the only one a person
  // causes; the rest are the agent or the system acting on a gate.
  'APPROVAL_REQUESTED',
  'APPROVAL_DECIDED',
  'APPROVAL_EXPIRED',
  'APPROVAL_CONSUMED',
  'APPROVAL_GATE_REJECTED',
  // Text from outside that reads like an order (T-55). Written with the step
  // that read it, once per source in a run. A signal for people: nothing is
  // blocked or changed because of it.
  'UNTRUSTED_TEXT_FLAGGED',
]);
export type AuditAction = z.infer<typeof AuditActionSchema>;

export const AuditActorTypeSchema = z.enum(['AGENT', 'USER', 'SYSTEM']);
export type AuditActorType = z.infer<typeof AuditActorTypeSchema>;
