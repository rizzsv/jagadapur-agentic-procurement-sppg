import { Injectable } from '@nestjs/common';
import {
  ApprovalPayloadSchema,
  type ApprovalDecisionType,
  type ApprovalGate,
  type ApprovalStatus,
  type UserRole,
} from '@dapurjaga/shared';

import { assertOrdersWritable, assertPeriodWritable } from '../../../common/period/period-lock.js';
import { AuditService } from '../../audit/application/audit.service.js';
import type { AuditData, AuditRecordInput } from '../../audit/domain/event.js';
import { canTransition } from '../../agent/domain/run-state.js';
import { resolveApprovalStatus } from '../domain/decision-rules.js';
import { ApprovalError } from '../domain/errors.js';
import { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../prisma/prisma.service.js';

/**
 * The approval's rows (T-38, BACKEND.md §6).
 *
 * Every write here happens in one transaction with two other things: the
 * `AuditEvent` that records it, and the change of the run's own status. That
 * grouping is the point of the class. An approval created without its event
 * would be a gate with no trail; a gate recorded without the run moving to
 * `WAITING_APPROVAL` would be a run that kept talking to the model while a
 * human was being asked to decide.
 *
 * The run status is changed from here rather than through
 * `AgentRunRepository`, which lives in a module that imports this one. Only the
 * pure state machine is shared, and it is the part worth sharing: what may
 * follow what.
 *
 * Prisma types stop at this file.
 */

export type ApprovalTx = Prisma.TransactionClient;

export interface ApprovalDecisionRow {
  userId: string;
  role: UserRole;
  decision: ApprovalDecisionType;
  reason: string | null;
  payloadHashSeen: string;
  createdAt: Date;
}

export interface ApprovalRow {
  id: string;
  sppgId: string;
  runId: string;
  gate: ApprovalGate;
  status: ApprovalStatus;
  payload: unknown;
  payloadHash: string;
  summary: string;
  agentReason: string;
  requiredRoles: UserRole[];
  createdById: string;
  createdAt: Date;
  expiresAt: Date;
  decidedAt: Date | null;
  consumedAt: Date | null;
  consumedByTool: string | null;
  decisions: ApprovalDecisionRow[];
}

/** The run an approval belongs to, as the gate needs to know it. */
export interface ApprovalRunRow {
  id: string;
  sppgId: string;
  periodId: string;
  status: string;
  createdById: string;
  ruleConfigVersion: number;
}

export interface CreateApprovalInput {
  sppgId: string;
  runId: string;
  gate: ApprovalGate;
  payload: Prisma.InputJsonValue;
  payloadHash: string;
  summary: string;
  agentReason: string;
  requiredRoles: readonly UserRole[];
  createdById: string;
  /** The run's clock, so the row and its event are dated by the run. */
  createdAt: Date;
  expiresAt: Date;
  /** Summary fields for the audit event. Never the payload itself. */
  auditData: AuditData;
}

export interface RecordDecisionInput {
  approvalId: string;
  sppgId: string;
  runId: string;
  userId: string;
  role: UserRole;
  decision: ApprovalDecisionType;
  reason: string | null;
  payloadHashSeen: string;
  decidedAt: Date;
  /**
   * The roles this gate needs, so the status is resolved again inside the
   * transaction rather than trusted from a read that happened before it.
   */
  requiredRoles: readonly UserRole[];
  auditData: AuditData;
}

const DECISION_SELECT = {
  userId: true,
  role: true,
  decision: true,
  reason: true,
  payloadHashSeen: true,
  createdAt: true,
} as const;

const APPROVAL_SELECT = {
  id: true,
  sppgId: true,
  runId: true,
  gate: true,
  status: true,
  payload: true,
  payloadHash: true,
  summary: true,
  agentReason: true,
  requiredRoles: true,
  createdById: true,
  createdAt: true,
  expiresAt: true,
  decidedAt: true,
  consumedAt: true,
  consumedByTool: true,
  decisions: { orderBy: { createdAt: 'asc' }, select: DECISION_SELECT },
} as const;

@Injectable()
export class ApprovalRepository {
  public constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * One approval, scoped to a kitchen.
   *
   * `sppgId` goes inside the `where` rather than being compared afterwards, so
   * "not yours" and "does not exist" are the same 404 and neither confirms the
   * other (SECURITY.md §2). The caller never gets a row it may not read.
   */
  public async findForSppg(id: string, sppgId: string): Promise<ApprovalRow | null> {
    return this.prisma.approval.findFirst({ where: { id, sppgId }, select: APPROVAL_SELECT });
  }

  /** One approval by id alone, for the executor, which has no HTTP caller. */
  public async findById(id: string): Promise<ApprovalRow | null> {
    return this.prisma.approval.findUnique({ where: { id }, select: APPROVAL_SELECT });
  }

  /**
   * The approver's queue: this kitchen's approvals that this role decides.
   *
   * Filtered on `requiredRoles` rather than served to everyone, because a queue
   * is a list of things *you* have to act on. A Mitra looking at G1 would see
   * work they cannot do, and the card would have to explain the 403 afterwards.
   */
  public async findQueue(request: {
    sppgId: string;
    role: UserRole;
    status: ApprovalStatus;
  }): Promise<ApprovalRow[]> {
    return this.prisma.approval.findMany({
      where: {
        sppgId: request.sppgId,
        status: request.status,
        requiredRoles: { has: request.role },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: APPROVAL_SELECT,
    });
  }

  /**
   * The gate a paused run is waiting to hear about (T-38 decision 6).
   *
   * The most recently decided one, because a run that was rejected, re-planned
   * and asked again has two, and the observation must carry the latest answer.
   * `PENDING` is excluded: there is nothing to tell the model yet, and resuming
   * on a half-signed G4 would let the agent act on one of two approvals.
   * `CONSUMED` is an approval the run already acted on: one cut off after that
   * must still know that it was approved.
   */
  public async findLatestDecidedForRun(runId: string): Promise<ApprovalRow | null> {
    return this.prisma.approval.findFirst({
      where: { runId, status: { in: ['APPROVED', 'CONSUMED', 'REJECTED'] } },
      orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }],
      select: APPROVAL_SELECT,
    });
  }

  /** How often a gate was refused in one run, for the re-plan limit (KAN-28). */
  public async countRejected(runId: string, gate: ApprovalGate): Promise<number> {
    return this.prisma.approval.count({ where: { runId, gate, status: 'REJECTED' } });
  }

  public async findRun(runId: string): Promise<ApprovalRunRow | null> {
    const run = await this.prisma.agentRun.findUnique({
      where: { id: runId },
      select: {
        id: true,
        periodId: true,
        status: true,
        createdById: true,
        ruleConfigVersion: true,
        period: { select: { sppgId: true } },
      },
    });
    if (run === null) {
      return null;
    }
    return {
      id: run.id,
      sppgId: run.period.sppgId,
      periodId: run.periodId,
      status: run.status,
      createdById: run.createdById,
      ruleConfigVersion: run.ruleConfigVersion,
    };
  }

  /**
   * The approval, the run's pause, and the event, in one transaction.
   *
   * `APPROVAL_REQUESTED` is written by the agent, because the agent asked. The
   * person who will answer is recorded later, by their own decision event.
   */
  public async create(input: CreateApprovalInput): Promise<ApprovalRow> {
    return this.prisma.$transaction(async (tx) => {
      await assertTargetWritable(tx, input);
      const created = await tx.approval.create({
        data: {
          sppgId: input.sppgId,
          runId: input.runId,
          gate: input.gate,
          status: 'PENDING',
          payload: input.payload,
          payloadHash: input.payloadHash,
          summary: input.summary,
          agentReason: input.agentReason,
          requiredRoles: [...input.requiredRoles],
          createdById: input.createdById,
          createdAt: input.createdAt,
          expiresAt: input.expiresAt,
        },
        select: APPROVAL_SELECT,
      });

      await this.moveRun(tx, input.runId, 'WAITING_APPROVAL');
      await this.audit.record(tx, {
        ...this.agentEvent(input.sppgId, input.createdAt),
        action: 'APPROVAL_REQUESTED',
        entityId: created.id,
        runId: input.runId,
        afterHash: input.payloadHash,
        data: input.auditData,
      });

      return created;
    });
  }

  /**
   * One person's decision, the approval's new status, and the run's resumption.
   *
   * The run only moves when the gate actually resolved: G4's first approver
   * leaves it `WAITING_APPROVAL`, because there is still nothing for the agent
   * to resume on (decision 2).
   */
  public async recordDecision(input: RecordDecisionInput): Promise<ApprovalRow> {
    return this.prisma.$transaction(async (tx) => {
      // One decision at a time. Without the lock, two approvers of a G4 who
      // sign together each see only their own signature, both leave it
      // `PENDING`, and an approval signed by both can never be used (T-43).
      await tx.$queryRaw`SELECT id FROM "Approval" WHERE id = ${input.approvalId} FOR UPDATE`;
      const before = await tx.approval.findUniqueOrThrow({
        where: { id: input.approvalId },
        select: {
          status: true,
          runId: true,
          payload: true,
          decisions: { select: { userId: true } },
        },
      });
      if (before.status === 'EXPIRED') {
        throw new ApprovalError('APPROVAL_EXPIRED', 'Approval ini sudah lewat 12 jam.', {
          approvalId: input.approvalId,
        });
      }
      if (
        before.status !== 'PENDING' ||
        before.decisions.some((decision) => decision.userId === input.userId)
      ) {
        throw new ApprovalError('APPROVAL_ALREADY_DECIDED', 'Approval ini baru saja diputuskan.', {
          approvalId: input.approvalId,
        });
      }
      await assertTargetWritable(tx, before);

      await tx.approvalDecision.create({
        data: {
          approvalId: input.approvalId,
          userId: input.userId,
          role: input.role,
          decision: input.decision,
          reason: input.reason,
          payloadHashSeen: input.payloadHashSeen,
          createdAt: input.decidedAt,
        },
        select: { id: true },
      });

      // Resolved from the decisions as they stand under the lock, not from the
      // list the caller read before it.
      const recorded = await tx.approvalDecision.findMany({
        where: { approvalId: input.approvalId },
        select: { userId: true, role: true, decision: true },
      });
      const resolvedStatus = resolveApprovalStatus({
        requiredRoles: input.requiredRoles,
        decisions: recorded,
      });

      const settled = resolvedStatus !== 'PENDING';
      await tx.approval.update({
        where: { id: input.approvalId },
        data: { status: resolvedStatus, decidedAt: settled ? input.decidedAt : null },
        select: { id: true },
      });
      const updated = await tx.approval.findUniqueOrThrow({
        where: { id: input.approvalId },
        select: APPROVAL_SELECT,
      });

      if (settled) {
        await this.moveRun(tx, input.runId, 'RESUMABLE');
      }

      await this.audit.record(tx, {
        sppgId: input.sppgId,
        occurredAt: input.decidedAt,
        // A person, named, with the role they held at the time: this is the
        // one event in the trail that answers "who signed this off", and
        // `User.role` is today's role, not that one (DATA.md §1a).
        actorType: 'USER',
        actorId: input.userId,
        actorRole: input.role,
        action: 'APPROVAL_DECIDED',
        entityType: 'Approval',
        entityId: input.approvalId,
        runId: input.runId,
        stepId: null,
        beforeHash: null,
        afterHash: input.payloadHashSeen,
        data: { ...input.auditData, resolvedStatus },
      });

      return updated;
    });
  }

  /**
   * Expires an approval and, with it, the run that was waiting on it
   * (decision 7).
   *
   * Lazy: there is no cron. The twelve hours are checked every time the row is
   * read, decided or spent, and the first read past the deadline is what writes
   * the `EXPIRED` status and the event. A sweeper would be a second place the
   * rule lives, and on Cloud Run's request-based CPU it would not reliably run
   * at all (ADR-004).
   */
  public async markExpired(input: {
    approval: {
      id: string;
      sppgId: string;
      runId: string;
      gate: ApprovalGate;
      payloadHash: string;
    };
    occurredAt: Date;
  }): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      // Guarded on the statuses the twelve hours apply to, so two readers
      // racing past the deadline produce one event and not two.
      const changed = await tx.approval.updateMany({
        where: { id: input.approval.id, status: { in: ['PENDING', 'APPROVED'] } },
        data: { status: 'EXPIRED' },
      });
      if (changed.count === 0) {
        return;
      }

      await this.moveRun(tx, input.approval.runId, 'EXPIRED');
      await this.audit.record(tx, {
        sppgId: input.approval.sppgId,
        occurredAt: input.occurredAt,
        // `SYSTEM`: nobody did this. A deadline passed (DATA.md §1a).
        actorType: 'SYSTEM',
        actorId: null,
        actorRole: null,
        action: 'APPROVAL_EXPIRED',
        entityType: 'Approval',
        entityId: input.approval.id,
        runId: input.approval.runId,
        stepId: null,
        beforeHash: null,
        afterHash: input.approval.payloadHash,
        data: { gate: input.approval.gate, payloadHash: input.approval.payloadHash },
      });
    });
  }

  /**
   * Spends an approval, inside the caller's transaction (decision 8).
   *
   * One `UPDATE … WHERE status = 'APPROVED' AND "consumedAt" IS NULL`, and the
   * row count is the answer. That is the whole of "used exactly once": two
   * executions racing with the same `approvalId` both run this statement, one
   * updates a row and one updates none, and the loser's handler never runs
   * because it is inside the transaction that is about to roll back. A read
   * followed by a write would let both pass.
   */
  public async consume(
    tx: ApprovalTx,
    input: { approvalId: string; toolName: string; consumedAt: Date },
  ): Promise<boolean> {
    const changed = await tx.approval.updateMany({
      where: { id: input.approvalId, status: 'APPROVED', consumedAt: null },
      data: {
        status: 'CONSUMED',
        consumedAt: input.consumedAt,
        consumedByTool: input.toolName,
      },
    });
    return changed.count === 1;
  }

  /** Runs `work` in one transaction, so the gate and the handler commit together. */
  public async inTransaction<T>(work: (tx: ApprovalTx) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => work(tx));
  }

  public async recordAudit(tx: ApprovalTx, input: AuditRecordInput): Promise<void> {
    await this.audit.record(tx, input);
  }

  public async recordAuditAlone(input: AuditRecordInput): Promise<void> {
    await this.audit.recordAlone(input);
  }

  /**
   * Moves the run, when the machine allows it.
   *
   * Silent when it does not, and that is deliberate rather than lax: a run that
   * has already `FAILED` for its own reasons must not be dragged back into
   * `WAITING_APPROVAL` by a late expiry sweep, and a throw there would turn a
   * harmless ordering into a 500 on somebody's approval card.
   */
  private async moveRun(
    tx: ApprovalTx,
    runId: string,
    to: 'WAITING_APPROVAL' | 'RESUMABLE' | 'EXPIRED',
  ): Promise<void> {
    const run = await tx.agentRun.findUnique({ where: { id: runId }, select: { status: true } });
    if (run === null || !canTransition(run.status, to)) {
      return;
    }
    await tx.agentRun.update({ where: { id: runId }, data: { status: to } });
  }

  /** The fields every agent-caused approval event shares. */
  private agentEvent(
    sppgId: string,
    occurredAt: Date,
  ): Omit<AuditRecordInput, 'action' | 'entityId' | 'runId' | 'data'> {
    return {
      sppgId,
      occurredAt,
      actorType: 'AGENT',
      actorId: null,
      actorRole: null,
      entityType: 'Approval',
      stepId: null,
      beforeHash: null,
      afterHash: null,
    };
  }
}

/**
 * Refuses an approval about a locked period, whether it is being asked for,
 * approved or rejected (T-51).
 *
 * For a claim or a payment that is the period the goods were bought in, which can
 * be an earlier one than the run's.
 */
async function assertTargetWritable(
  tx: ApprovalTx,
  approval: { runId: string; payload: unknown },
): Promise<void> {
  const payload = ApprovalPayloadSchema.safeParse(approval.payload).data;
  if (payload?.gate === 'G3') {
    await assertOrdersWritable(tx, { goodsReceipts: { some: { id: payload.goodsReceiptId } } });
    return;
  }
  if (payload?.gate === 'G4') {
    const invoiceIds = payload.invoices.map(({ invoiceId }) => invoiceId);
    await assertOrdersWritable(tx, { invoices: { some: { id: { in: invoiceIds } } } });
    return;
  }
  const { periodId } = await tx.agentRun.findUniqueOrThrow({
    where: { id: approval.runId },
    select: { periodId: true },
  });
  await assertPeriodWritable(tx, periodId);
}
