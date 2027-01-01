import { Injectable } from '@nestjs/common';
import {
  G5ApprovalPayloadSchema,
  GoodsReceiptLinesSchema,
  InvoiceMatchResultSchema,
  type PeriodReport,
  type UserRole,
} from '@dapurjaga/shared';

import { PeriodLockedError } from '../../../common/period/period-lock.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { readClosingGoal } from '../../agent/domain/close-run.js';
import { parseRuleParams } from '../../rules/domain/rule-params.js';
import {
  buildPeriodReport,
  type PeriodReportInput,
  type ReportReceipt,
} from '../domain/period-report.js';

export type ReportTx = Prisma.TransactionClient;

export interface PeriodLockRow {
  sequence: number;
  lockedAt: Date | null;
  lockedBy: { name: string; role: UserRole } | null;
}

interface ReadRequest {
  /** Filtered on, so another kitchen's period is the same as none. */
  sppgId: string;
  periodId: string;
  ruleConfigVersion: number;
}

const SUPPLIER = { select: { code: true, name: true } } as const;

/**
 * The rows a period report is made of (T-51).
 *
 * Depends on Prisma alone: the approval module builds G5 from it and the report
 * module serves it, and neither may pull in the other.
 */
@Injectable()
export class PeriodReportRepository {
  public constructor(private readonly prisma: PrismaService) {}

  /** The report as the rows stand now, or null when the kitchen has no such period. */
  public async read(request: ReadRequest, tx?: ReportTx): Promise<PeriodReport | null> {
    const input = await readInput(tx ?? this.prisma, request);
    return input === null ? null : buildPeriodReport(input);
  }

  /**
   * The same, holding the period against every other write until `tx` ends.
   *
   * `FOR UPDATE` waits for the writers that took the row `FOR SHARE`
   * (`assertPeriodWritable`), so what is read next includes what they wrote.
   */
  public async readForLock(request: ReadRequest, tx: ReportTx): Promise<PeriodReport | null> {
    const [period] = await tx.$queryRaw<{ sequence: number; lockedAt: Date | null }[]>`
      SELECT "sequence", "lockedAt" FROM "Period" WHERE "id" = ${request.periodId} FOR UPDATE`;
    if (period !== undefined && period.lockedAt !== null) {
      throw new PeriodLockedError(period.sequence);
    }
    return this.read(request, tx);
  }

  public async findLock(sppgId: string, periodId: string): Promise<PeriodLockRow | null> {
    return this.prisma.period.findFirst({
      where: { id: periodId, sppgId },
      select: { sequence: true, lockedAt: true, lockedBy: { select: { name: true, role: true } } },
    });
  }

  /** What was signed for a locked period, or null when nothing was. */
  public async findSigned(periodId: string): Promise<PeriodReport | null> {
    const approval = await this.prisma.approval.findFirst({
      where: { gate: 'G5', status: 'CONSUMED', agentRun: { periodId } },
      orderBy: [{ consumedAt: 'desc' }, { id: 'desc' }],
      select: { payload: true },
    });
    return approval === null ? null : G5ApprovalPayloadSchema.parse(approval.payload).report;
  }

  /** The signed report and who signed it, inside the gate's transaction. */
  public async findApproved(
    tx: ReportTx,
    approvalId: string,
  ): Promise<{ report: PeriodReport; approverId: string | null }> {
    const approval = await tx.approval.findUniqueOrThrow({
      where: { id: approvalId },
      select: {
        payload: true,
        decisions: { where: { decision: 'APPROVE' }, select: { userId: true }, take: 1 },
      },
    });
    return {
      report: G5ApprovalPayloadSchema.parse(approval.payload).report,
      approverId: approval.decisions[0]?.userId ?? null,
    };
  }

  /** Locks the period. `status` and `lockedAt` only ever change together here. */
  public async lock(
    tx: ReportTx,
    request: { report: PeriodReport; approverId: string; lockedAt: Date },
  ): Promise<void> {
    const { report, approverId, lockedAt } = request;
    await tx.period.update({
      where: { id: report.periodId },
      data: {
        status: 'LOCKED',
        lockedAt,
        lockedById: approverId,
        carryOutRupiah: BigInt(report.carryOutRupiah),
      },
    });
  }

  public async inTransaction<T>(work: (tx: ReportTx) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(work);
  }
}

async function readInput(
  client: ReportTx,
  { sppgId, periodId, ruleConfigVersion }: ReadRequest,
): Promise<PeriodReportInput | null> {
  const period = await client.period.findFirst({
    where: { id: periodId, sppgId },
    select: { id: true, sequence: true, startDate: true, endDate: true, carryInRupiah: true },
  });
  if (period === null) {
    return null;
  }
  const { params } = await client.ruleConfig.findUniqueOrThrow({
    where: { version: ruleConfigVersion },
    select: { params: true },
  });
  const rules = parseRuleParams(params, ruleConfigVersion);
  const menuDays = await client.menuPlan.findMany({
    where: { periodId },
    select: { serviceDate: true, portions: true, portionGroups: true },
  });
  const orders = await client.purchaseOrder.findMany({
    where: { periodId },
    select: {
      id: true,
      number: true,
      status: true,
      totalRupiah: true,
      supplier: SUPPLIER,
      goodsReceipts: { select: { id: true, status: true, notes: true, lines: true } },
      invoices: {
        select: {
          id: true,
          number: true,
          status: true,
          amountRupiah: true,
          matchResult: true,
          payment: {
            select: { id: true, status: true, amountRupiah: true, failureReason: true },
          },
        },
      },
      supplierClaims: {
        select: {
          id: true,
          kind: true,
          status: true,
          amountRupiah: true,
          failureReason: true,
          agentRunId: true,
        },
      },
    },
  });
  const waivers = await client.approval.findMany({
    where: { gate: 'G2', agentRun: { periodId } },
    select: {
      id: true,
      runId: true,
      status: true,
      payload: true,
      decisions: {
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { role: true, decision: true, reason: true, user: { select: { name: true } } },
      },
    },
  });

  const named = orders.map((order) => ({
    ...order,
    supplier: {
      poNumber: order.number,
      supplierCode: order.supplier.code,
      supplierName: order.supplier.name,
    },
  }));
  const invoices = named.flatMap((order) =>
    order.invoices.map(({ matchResult, ...invoice }) => ({
      ...invoice,
      ...order.supplier,
      matchResult: matchResult === null ? null : InvoiceMatchResultSchema.parse(matchResult),
    })),
  );
  const claims = named.flatMap((order) =>
    order.supplierClaims.map((claim) => ({ ...claim, ...order.supplier })),
  );
  const messages = await findMessages(client, [
    ...orders.map(({ id }) => id),
    ...claims.map(({ id }) => id),
    ...invoices.flatMap(({ payment }) => (payment === null ? [] : [payment.id])),
  ]);

  return {
    period: {
      id: period.id,
      sequence: period.sequence,
      startDate: toDay(period.startDate),
      endDate: toDay(period.endDate),
      carryInRupiah: period.carryInRupiah,
    },
    ruleConfigVersion,
    budgetPerPortionRupiah: rules.ingredientBudgetPerPortion,
    maxPortionsPerDay: rules.maxPortionsPerDay,
    menuDays: menuDays.map((day) => ({ ...day, serviceDate: toDay(day.serviceDate) })),
    orders: orders.map(({ id, number, status, totalRupiah, goodsReceipts }) => ({
      id,
      number,
      status,
      totalRupiah,
      receiptCount: goodsReceipts.length,
    })),
    invoices,
    claims,
    receipts: await nameIngredients(
      client,
      named.flatMap((order) =>
        order.goodsReceipts.map((receipt) => ({ ...receipt, ...order.supplier })),
      ),
    ),
    waivers: waivers.map(({ decisions, ...waiver }) => ({
      ...waiver,
      decisions: decisions.map(({ user, role, decision, reason }) => ({
        name: user.name,
        role,
        decision,
        reason,
      })),
    })),
    pendingMessages: messages.filter(({ status }) => status === 'PENDING'),
    runs: await findRuns(client, {
      sppgId,
      periodId,
      invoiceIds: invoices.map(({ id }) => id),
      runIds: [...claims.map(({ agentRunId }) => agentRunId), ...messages.map((row) => row.runId)],
    }),
  };
}

interface MessageRow {
  id: string;
  status: string;
  subjectId: string;
  reference: string;
  runId: string | null;
}

/**
 * The outbox rows about these orders, payments and claims.
 *
 * By their payload, because a message keeps no column for its subject. Raw SQL:
 * Prisma cannot ask whether a JSON value is one of a list.
 */
async function findMessages(
  client: ReportTx,
  subjectIds: readonly string[],
): Promise<MessageRow[]> {
  return client.$queryRaw<MessageRow[]>`
    SELECT message.*, approval."runId" FROM (
      SELECT
        "id",
        "status"::text AS "status",
        "approvalId",
        COALESCE(
          "payload" ->> 'paymentId',
          "payload" #>> '{request,claimId}',
          "payload" #>> '{request,poId}'
        ) AS "subjectId",
        COALESCE(
          "payload" ->> 'invoiceNumber',
          "payload" #>> '{request,poNumber}',
          "payload" ->> 'number',
          "id"
        ) AS "reference"
      FROM "OutboxMessage"
    ) AS message
    LEFT JOIN "Approval" AS approval ON approval."id" = message."approvalId"
    WHERE message."subjectId" = ANY(${[...subjectIds]})`;
}

/**
 * The runs that worked on this period: its own, and runs of a later period that
 * claimed, matched or paid something of it.
 *
 * A run that closes the period is left out. Its status changes while it waits
 * for the signature, and the report it asks to have signed would change with it.
 */
async function findRuns(
  client: ReportTx,
  facts: {
    sppgId: string;
    periodId: string;
    invoiceIds: readonly string[];
    runIds: readonly (string | null)[];
  },
): Promise<PeriodReportInput['runs']> {
  const matched = await client.auditEvent.findMany({
    where: {
      sppgId: facts.sppgId,
      entityType: 'Invoice',
      entityId: { in: [...facts.invoiceIds] },
      action: { in: ['INVOICE_MATCHED', 'INVOICE_DISPUTED'] },
      runId: { not: null },
    },
    select: { runId: true },
  });
  const ids = [...facts.runIds, ...matched.map(({ runId }) => runId)].filter((id) => id !== null);
  const runs = await client.agentRun.findMany({
    where: {
      period: { sppgId: facts.sppgId },
      OR: [{ periodId: facts.periodId }, { id: { in: ids } }],
    },
    select: { id: true, goal: true, status: true },
  });
  return runs.filter(({ goal }) => readClosingGoal(goal) === null);
}

async function nameIngredients(
  client: ReportTx,
  receipts: readonly (Omit<ReportReceipt, 'lines'> & { lines: unknown })[],
): Promise<ReportReceipt[]> {
  const parsed = receipts.map((receipt) => ({
    ...receipt,
    lines: GoodsReceiptLinesSchema.parse(receipt.lines),
  }));
  const ingredients = await client.ingredient.findMany({
    where: { id: { in: parsed.flatMap(({ lines }) => lines.map((line) => line.ingredientId)) } },
    select: { id: true, code: true },
  });
  const codeOf = new Map(ingredients.map(({ id, code }) => [id, code]));
  return parsed.map((receipt) => ({
    ...receipt,
    lines: receipt.lines.map(({ ingredientId, unit, orderedQuantity, receivedQuantity, note }) => ({
      ingredientCode: codeOf.get(ingredientId) ?? ingredientId,
      unit,
      orderedQuantity,
      receivedQuantity,
      note,
    })),
  }));
}

/** A calendar column read back as a day, not as an instant in a timezone. */
function toDay(value: Date): string {
  return value.toISOString().slice(0, 10);
}
