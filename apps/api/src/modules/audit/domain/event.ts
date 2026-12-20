import type { AuditAction, AuditActorType } from '@dapurjaga/shared';

/**
 * What an audited action is, before it has a place in the chain (T-34).
 *
 * Pure: no clock, no database, no Nest. `occurredAt` is given rather than read,
 * because a trail whose timestamps come from `Date.now()` inside the hash can
 * never be replayed or tested (ARCHITECTURE.md §6).
 */

/**
 * Summary fields only. The rules for what may go in here are in DATA.md §1:
 * ids, tool names, statuses, verdicts, counts, totals as strings, hashes. Never
 * a bank account or any digit of one, never a key, never Gemini's `content`,
 * never raw supplier text.
 *
 * Nested arrays and objects are allowed because some summaries are per-entity
 * (a hash per draft purchase order). `bigint` is not: money crosses into the
 * trail as a decimal string, like everywhere else (BACKEND.md §2.4).
 */
export type AuditDataValue =
  | string
  | number
  | boolean
  | null
  | readonly AuditDataValue[]
  | { readonly [key: string]: AuditDataValue };

export type AuditData = Readonly<Record<string, AuditDataValue>>;

/** One action, as a caller describes it. */
export interface AuditRecordInput {
  sppgId: string;
  occurredAt: Date;
  actorType: AuditActorType;
  actorId: string | null;
  actorRole: string | null;
  action: AuditAction;
  entityType: string;
  entityId: string;
  /** The agent run this came from, when an agent did it. */
  runId: string | null;
  /** The `AgentStep` row, when the action *is* a step (decision 8). */
  stepId: string | null;
  beforeHash: string | null;
  afterHash: string | null;
  data: AuditData | null;
}

/** An event with its place in the chain decided. */
export interface AuditChainLink extends AuditRecordInput {
  seq: number;
  prevHash: string;
  hash: string;
}

/** The subset of an event's fields the chain hash covers (decision 3). */
export interface SignedAuditFields {
  seq: number;
  sppgId: string;
  occurredAt: Date;
  actorType: AuditActorType;
  actorId: string | null;
  action: AuditAction;
  entityType: string;
  entityId: string;
  runId: string | null;
  stepId: string | null;
  data: AuditData | null;
}

/** The signed view of an event, in the one shape the hash is computed over. */
export function toSignedFields(
  event: AuditChainLink | (AuditRecordInput & { seq: number }),
): SignedAuditFields {
  return {
    seq: event.seq,
    sppgId: event.sppgId,
    occurredAt: event.occurredAt,
    actorType: event.actorType,
    actorId: event.actorId,
    action: event.action,
    entityType: event.entityType,
    entityId: event.entityId,
    runId: event.runId,
    stepId: event.stepId,
    data: event.data,
  };
}
