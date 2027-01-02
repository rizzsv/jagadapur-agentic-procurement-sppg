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
 * never raw supplier text. The one exception is
 * `UNTRUSTED_TEXT_FLAGGED`, which keeps 80 cleaned characters as evidence (T-55).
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
  /**
   * The request this came from, for lining an event up against the server log
   * (INFRA.md §log). Optional on the way in and normalised to `null`, because
   * nothing supplies one yet and eleven call sites writing `traceId: null`
   * would say less than this sentence does. Signed either way — see below.
   */
  traceId?: string | null;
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
  /**
   * Signed, not merely stored.
   *
   * It is the answer to "under what authority", and it is the field an audit
   * reads when it asks whether the right person approved something. Unsigned,
   * a `PENGAWAS_KEUANGAN` on an event could be rewritten to `KEPALA_SPPG` with
   * one UPDATE and the chain would still verify — the role on the `User` row
   * is today's role, not the role held when the action happened, so the trail
   * is the only record of the latter and has to stand behind it.
   */
  actorRole: string | null;
  action: AuditAction;
  entityType: string;
  entityId: string;
  runId: string | null;
  stepId: string | null;
  /**
   * Covered by the hash, and null when there is none.
   *
   * These two are the proof that the entity behind the event was not edited
   * (DATA.md §1a), so leaving them out of the signed payload would have left
   * the proof itself unprotected: someone with the table could swap an
   * `afterHash` for the digest of a purchase order they had rewritten, and the
   * chain would still verify. They stay in the payload as `null` rather than
   * being dropped, so an event that has no entity hash and an event whose hash
   * was deleted do not serialise to the same bytes.
   */
  beforeHash: string | null;
  afterHash: string | null;
  /**
   * Signed, and `null` until something writes one.
   *
   * A forged `traceId` is not a forged amount, but it points an investigation
   * at the wrong request, and a column that SQL can reach while the hash
   * cannot is exactly the kind of gap this chain exists to refuse. Every column
   * of `AuditEvent` is now either inside the payload, part of the formula
   * (`prevHash`, `hash`), or deliberately outside it with a reason written
   * down (`id`, `createdAt` — see DATA.md §1a).
   */
  traceId: string | null;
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
    actorRole: event.actorRole,
    action: event.action,
    entityType: event.entityType,
    entityId: event.entityId,
    runId: event.runId,
    stepId: event.stepId,
    beforeHash: event.beforeHash,
    afterHash: event.afterHash,
    traceId: event.traceId ?? null,
    data: event.data,
  };
}
