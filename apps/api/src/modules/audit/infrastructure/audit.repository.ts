import { Injectable } from '@nestjs/common';
import type { AuditAction, AuditActorType } from '@dapurjaga/shared';

import { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { sppgLockKey } from '../domain/hash.js';
import type { AuditChainLink, AuditData } from '../domain/event.js';

/**
 * The trail's rows (T-34 decision 5a, BACKEND.md §1).
 *
 * **There is no update method and no delete method, and there never will be.**
 * That absence is the first half of append-only; the Postgres trigger in
 * `20261220090000_audit_chain` is the second, for everyone who reaches the
 * table without coming through here. Adding `updateAuditEvent` to this class
 * would be the change a reviewer has to refuse.
 *
 * Every write takes a transaction client rather than opening its own. The event
 * belongs in the caller's transaction — a trail that commits while the write it
 * describes rolls back is worse than no trail, because it says something
 * happened that did not (BACKEND.md rule 7).
 */

/** The caller's transaction. Writes never run outside one. */
export type AuditTx = Prisma.TransactionClient;

export interface AuditEventRow {
  seq: number;
  prevHash: string;
  hash: string;
  occurredAt: Date;
  actorType: AuditActorType;
  actorId: string | null;
  actorRole: string | null;
  action: string;
  entityType: string;
  entityId: string;
  runId: string | null;
  stepId: string | null;
  beforeHash: string | null;
  afterHash: string | null;
  traceId: string | null;
  data: unknown;
  sppgId: string;
}

@Injectable()
export class AuditRepository {
  public constructor(private readonly prisma: PrismaService) {}

  /**
   * Serialises this kitchen's chain for the rest of the transaction.
   *
   * Without it, two concurrent writers both read sequence N as the last one and
   * both try to write N+1: one gets a unique-violation and its *data write*
   * rolls back with it, so a legitimate allocation would fail because another
   * run happened to be auditing at the same moment. The lock is transactional,
   * so it is released by commit or rollback and never has to be unlocked by
   * hand.
   *
   * `pg_advisory_xact_lock` and not `SELECT ... FOR UPDATE`: there is no row to
   * lock before the first event of a kitchen exists, and a gap-free counter is
   * exactly the case a predicate lock cannot cover.
   */
  public async lockChain(tx: AuditTx, sppgId: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${sppgLockKey(sppgId)}::bigint)`;
  }

  /** The chain's current end, or null when this kitchen has no events yet. */
  public async findLastLink(
    tx: AuditTx,
    sppgId: string,
  ): Promise<{ seq: number; hash: string } | null> {
    return tx.auditEvent.findFirst({
      where: { sppgId },
      orderBy: { seq: 'desc' },
      select: { seq: true, hash: true },
    });
  }

  /** Appends one event. The only write this class has. */
  public async append(tx: AuditTx, link: AuditChainLink): Promise<{ id: string }> {
    return tx.auditEvent.create({
      data: {
        sppgId: link.sppgId,
        seq: link.seq,
        prevHash: link.prevHash,
        hash: link.hash,
        occurredAt: link.occurredAt,
        actorType: link.actorType,
        actorId: link.actorId,
        actorRole: link.actorRole,
        action: link.action,
        entityType: link.entityType,
        entityId: link.entityId,
        runId: link.runId,
        stepId: link.stepId,
        beforeHash: link.beforeHash,
        afterHash: link.afterHash,
        traceId: link.traceId ?? null,
        data: toJson(link.data),
      },
      select: { id: true },
    });
  }

  /** Every event of one kitchen, in order, for verification. */
  public async findChain(sppgId: string): Promise<AuditEventRow[]> {
    return this.prisma.auditEvent.findMany({
      where: { sppgId },
      orderBy: { seq: 'asc' },
      select: SELECTION,
    });
  }

  /** Every event one run caused, its tools' domain writes included. */
  public async findByRun(runId: string): Promise<AuditEventRow[]> {
    return this.prisma.auditEvent.findMany({
      where: { runId },
      orderBy: { seq: 'asc' },
      select: SELECTION,
    });
  }

  /**
   * The kitchen `GET /audit/verify` answers for.
   *
   * There is no authentication yet, so it is the one kitchen with an active
   * period — the same resolution `POST /agent-runs` uses, and recorded as an
   * assumption in the PR. When a token arrives, the kitchen comes from it and
   * only this method changes.
   */
  public async findActiveSppgId(): Promise<string | null> {
    const period = await this.prisma.period.findFirst({
      where: { status: 'ACTIVE' },
      orderBy: [{ sequence: 'desc' }],
      select: { sppgId: true },
    });
    return period?.sppgId ?? null;
  }
}

const SELECTION = {
  seq: true,
  prevHash: true,
  hash: true,
  occurredAt: true,
  actorType: true,
  actorId: true,
  actorRole: true,
  action: true,
  entityType: true,
  entityId: true,
  runId: true,
  stepId: true,
  beforeHash: true,
  afterHash: true,
  traceId: true,
  data: true,
  sppgId: true,
} as const;

/** Prisma's nullable Json column takes a value or its own null marker. */
function toJson(value: AuditData | null): Prisma.InputJsonValue | typeof Prisma.DbNull {
  return value === null ? Prisma.DbNull : { ...value };
}

/**
 * A stored row as the domain's chain functions want it.
 *
 * Every signed column is selected above and carried through here. A signed
 * column left out of `SELECTION` would be worse than an unsigned one: the
 * verifier would rebuild it as `null`, match the writer's `null`, and report a
 * tampered row as valid.
 */
export function toChainLink(row: AuditEventRow): AuditChainLink {
  return {
    seq: row.seq,
    prevHash: row.prevHash,
    hash: row.hash,
    sppgId: row.sppgId,
    occurredAt: row.occurredAt,
    actorType: row.actorType,
    actorId: row.actorId,
    actorRole: row.actorRole,
    action: row.action as AuditAction,
    entityType: row.entityType,
    entityId: row.entityId,
    runId: row.runId,
    stepId: row.stepId,
    beforeHash: row.beforeHash,
    afterHash: row.afterHash,
    traceId: row.traceId,
    data: readData(row.data),
  };
}

/**
 * The stored `data` as the hash needs it.
 *
 * Read back rather than trusted: a hand-edited row may hold anything, and the
 * honest reading of "anything" is to hash whatever is actually there, so a
 * tampered payload breaks the hash instead of being quietly normalised away.
 */
function readData(value: unknown): AuditData | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  return value as AuditData;
}
