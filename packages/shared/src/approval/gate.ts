/**
 * What a gate is, and who has to say yes to it (T-38, PRD.md §6).
 *
 * The role table lives in shared rather than in the API because three readers
 * need the same one: the service that creates an approval and writes
 * `requiredRoles` onto the row, the decision endpoint that checks a caller
 * against it, and the approval card (T-44) that has to say "menunggu Kepala
 * SPPG" before anybody presses anything.
 *
 * `requiredRoles` is stored on the row as well, and that is not duplication:
 * the table here is today's policy, the column is the policy that governed one
 * particular approval. A gate whose approvers change next week must not
 * retroactively change who signed off last week.
 *
 * Pure module: Zod only.
 */

import { z } from 'zod';

import { ApprovalGateSchema, type ApprovalGate, type UserRole } from '../enums.js';

/** How long an approval is good for (ADR-003). */
export const APPROVAL_TTL_HOURS = 12;
export const APPROVAL_TTL_MS = APPROVAL_TTL_HOURS * 60 * 60 * 1_000;

/** What a person can say about an approval. */
export const ApprovalDecisionTypeSchema = z.enum(['APPROVE', 'REJECT']);
export type ApprovalDecisionType = z.infer<typeof ApprovalDecisionTypeSchema>;

/**
 * Which roles must each approve before a gate opens (PRD.md §6).
 *
 * G4 is the one with two, and the structure is a list for all five rather than
 * a count so that T-43 adds its second approver by reading this table instead
 * of by special-casing G4 in the service. A count would have said "two people"
 * where the rule says "the Kepala SPPG *and* the Mitra".
 */
export const REQUIRED_ROLES_BY_GATE: Readonly<Record<ApprovalGate, readonly UserRole[]>> = {
  G1: ['KEPALA_SPPG'],
  G2: ['KEPALA_SPPG'],
  G3: ['KEPALA_SPPG'],
  G4: ['KEPALA_SPPG', 'MITRA'],
  G5: ['KEPALA_SPPG'],
};

export function requiredRolesFor(gate: ApprovalGate): readonly UserRole[] {
  return REQUIRED_ROLES_BY_GATE[gate];
}

/**
 * Which gate authorises which external tool (BACKEND.md §5.3).
 *
 * Read in that direction — given the tool the model called, which gate must the
 * approval carry — because that is the question the executor asks. Only
 * `send_purchase_orders` has a handler to guard in this task (T-39 writes it);
 * the other two arrive with T-41 and T-43. The table is written out once here
 * rather than grown three times inside the executor.
 */
export const GATE_BY_EXTERNAL_TOOL: Readonly<Record<string, ApprovalGate>> = {
  send_purchase_orders: 'G1',
  propose_return: 'G3',
  schedule_payment: 'G4',
};

export const ApprovalGateListSchema = z.array(ApprovalGateSchema);
