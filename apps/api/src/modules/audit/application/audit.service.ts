import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  AuditEventViewSchema,
  AuditVerificationSchema,
  type AuditEventView,
  type AuditVerification,
} from '@dapurjaga/shared';

import { PrismaService } from '../../../prisma/prisma.service.js';
import { GENESIS_HASH, hashChainLink } from '../domain/hash.js';
import { toSignedFields, type AuditChainLink, type AuditRecordInput } from '../domain/event.js';
import { verifyChain } from '../domain/verify.js';
import {
  AuditRepository,
  toChainLink,
  type AuditEventRow,
  type AuditTx,
} from '../infrastructure/audit.repository.js';

/**
 * Writing and verifying the trail (T-34, BACKEND.md rule 7).
 *
 * `record` takes the caller's transaction, which is the whole design: the event
 * and the write it describes commit together or neither does. A service that
 * opened its own transaction would produce orphan events on every failed write,
 * and an orphan event is a lie about what happened.
 *
 * Inside that transaction it takes an advisory lock on the kitchen before
 * reading the chain's end. Read-then-write without it is the classic race, and
 * the symptom would not be a missing event — it would be a unique violation
 * that rolls back somebody's legitimate purchase orders.
 */

/** Injected so a test can fix the clock and so domain code never reads one. */
export const AUDIT_CLOCK = Symbol('AUDIT_CLOCK');
export type AuditClock = () => Date;

const defaultClock: AuditClock = () => new Date();

@Injectable()
export class AuditService {
  public constructor(
    private readonly repository: AuditRepository,
    private readonly prisma: PrismaService,
    @Optional() @Inject(AUDIT_CLOCK) private readonly clock: AuditClock = defaultClock,
  ) {}

  /** The clock callers use for `occurredAt` when they have no run clock. */
  public now(): Date {
    return this.clock();
  }

  /**
   * Appends one event inside the caller's transaction.
   *
   * Returns the row's id so a caller can name it later; nothing is required to
   * use it.
   */
  public async record(tx: AuditTx, input: AuditRecordInput): Promise<{ id: string; seq: number }> {
    await this.repository.lockChain(tx, input.sppgId);
    const last = await this.repository.findLastLink(tx, input.sppgId);

    const seq = (last?.seq ?? 0) + 1;
    const prevHash = last?.hash ?? GENESIS_HASH;
    const link: AuditChainLink = {
      ...input,
      seq,
      prevHash,
      hash: hashChainLink(prevHash, toSignedFields({ ...input, seq })),
    };

    const created = await this.repository.append(tx, link);
    return { id: created.id, seq };
  }

  /**
   * Appends one event in a transaction of its own.
   *
   * For the actions that change no data — `COMPLIANCE_CHECKED` is the one so
   * far — where there is no caller transaction to join. Still a transaction,
   * because the advisory lock is `xact` and needs one.
   */
  public async recordAlone(input: AuditRecordInput): Promise<{ id: string; seq: number }> {
    return this.prisma.$transaction(async (tx) => this.record(tx, input));
  }

  /**
   * Recomputes the active kitchen's chain from `seq = 1` (decision 9).
   *
   * Reads every event rather than the last one: the point is to prove that no
   * row in the middle was touched, and that cannot be proved from the end.
   */
  public async verifyActive(): Promise<AuditVerification> {
    const sppgId = await this.repository.findActiveSppgId();
    if (sppgId === null) {
      return AuditVerificationSchema.parse({
        valid: true,
        sppgId: 'TIDAK_ADA',
        eventCount: 0,
        lastSeq: 0,
        lastHash: GENESIS_HASH,
        brokenAtSeq: null,
        reason: null,
      });
    }
    return this.verify(sppgId);
  }

  public async verify(sppgId: string): Promise<AuditVerification> {
    const rows = await this.repository.findChain(sppgId);
    const result = verifyChain(rows.map((row) => toChainLink(row)));
    return AuditVerificationSchema.parse({ ...result, sppgId });
  }

  /** One run's events, the domain writes its tools made included. */
  public async findByRun(runId: string): Promise<AuditEventView[]> {
    const rows = await this.repository.findByRun(runId);
    return rows.map((row) => AuditEventViewSchema.parse(toView(row)));
  }
}

function toView(row: AuditEventRow): unknown {
  return {
    seq: row.seq,
    occurredAt: row.occurredAt.toISOString(),
    actorType: row.actorType,
    actorId: row.actorId,
    actorRole: row.actorRole,
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    runId: row.runId,
    stepId: row.stepId,
    beforeHash: row.beforeHash,
    afterHash: row.afterHash,
    prevHash: row.prevHash,
    hash: row.hash,
    data: readData(row.data),
  };
}

function readData(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}
