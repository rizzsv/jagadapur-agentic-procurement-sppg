import { Injectable } from '@nestjs/common';
import {
  INVOICE_LIST_LIMIT,
  InvoiceLinesSchema,
  InvoiceMatchResultSchema,
  type InvoiceDetail,
  type InvoiceLine,
  type InvoiceMatchResult,
  type InvoiceStatus,
  type InvoiceSummary,
} from '@dapurjaga/shared';

import { assertOrdersWritable, assertPeriodWritable } from '../../../common/period/period-lock.js';
import { Prisma, type PurchaseOrderStatus } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import type { AuthenticatedUser } from '../../../common/guards/authenticated-user.js';
import { AuditService } from '../../audit/application/audit.service.js';
import { InvoiceError } from '../domain/errors.js';

type Tx = Prisma.TransactionClient;

/** Fifty bills at a few queries each, with room for a slow connection. */
const MATCH_TRANSACTION_MS = 30_000;

/** A bill as typed in, its commodities resolved and its total checked. */
export interface NewInvoice {
  poNumber: string;
  number: string;
  issuedAt: Date;
  amountRupiah: bigint;
  lines: InvoiceLine[];
}

/** Orders that reached the supplier, so a bill for them can exist. */
const BILLABLE: readonly PurchaseOrderStatus[] = [
  'SENT',
  'PARTIALLY_RECEIVED',
  'RECEIVED',
  'CLOSED_SHORT',
  'INVOICED',
  'MATCHED',
  'PAID',
];
/** Where a first bill, or a match, still moves an order forward. */
const BEFORE_INVOICED: PurchaseOrderStatus[] = [
  'SENT',
  'PARTIALLY_RECEIVED',
  'RECEIVED',
  'CLOSED_SHORT',
];
const BEFORE_MATCHED: PurchaseOrderStatus[] = [
  'PARTIALLY_RECEIVED',
  'RECEIVED',
  'CLOSED_SHORT',
  'INVOICED',
];

const SUMMARY = {
  id: true,
  number: true,
  status: true,
  amountRupiah: true,
  matchResult: true,
  issuedAt: true,
  receivedAt: true,
  matchedAt: true,
  purchaseOrder: {
    select: { number: true, supplier: { select: { code: true, name: true } } },
  },
} satisfies Prisma.InvoiceSelect;

/** The rows behind `/invoices` (T-50). Every read is held to one kitchen. */
@Injectable()
export class InvoiceRepository {
  public constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  public async findIngredientIds(codes: readonly string[]): Promise<Map<string, string>> {
    const rows = await this.prisma.ingredient.findMany({
      where: { code: { in: [...codes] } },
      select: { id: true, code: true },
    });
    return new Map(rows.map(({ id, code }) => [code, id]));
  }

  /** Writes a bill, moves its order to `INVOICED`, and says who typed it in. */
  public async record(invoice: NewInvoice, user: AuthenticatedUser): Promise<string> {
    return this.prisma.$transaction(async (tx) => {
      const orderId = await this.lockBillableOrder(tx, invoice, user.sppgId);
      const { id } = await tx.invoice.create({
        data: {
          purchaseOrderId: orderId,
          number: invoice.number,
          status: 'RECEIVED',
          amountRupiah: invoice.amountRupiah,
          lines: invoice.lines,
          issuedAt: invoice.issuedAt,
        },
        select: { id: true },
      });
      await tx.purchaseOrder.updateMany({
        where: { id: orderId, status: { in: BEFORE_INVOICED } },
        data: { status: 'INVOICED' },
      });
      await this.audit.record(tx, {
        sppgId: user.sppgId,
        occurredAt: this.audit.now(),
        actorType: 'USER',
        actorId: user.userId,
        actorRole: user.role,
        action: 'INVOICE_RECORDED',
        entityType: 'Invoice',
        entityId: id,
        runId: null,
        stepId: null,
        beforeHash: null,
        afterHash: null,
        data: {
          invoiceId: id,
          number: invoice.number,
          poNumber: invoice.poNumber,
          amountRupiah: invoice.amountRupiah.toString(),
        },
      });
      return id;
    });
  }

  /** The order a bill is for. Locked, so two people cannot enter one bill twice. */
  private async lockBillableOrder(tx: Tx, invoice: NewInvoice, sppgId: string): Promise<string> {
    const { poNumber } = invoice;
    const found = await tx.purchaseOrder.findFirst({
      where: { number: poNumber, period: { sppgId } },
      select: { id: true, periodId: true },
    });
    if (found === null) {
      throw new InvoiceError('PURCHASE_ORDER_NOT_FOUND', `PO ${poNumber} tidak ada.`);
    }
    await assertPeriodWritable(tx, found.periodId);
    await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${found.id} FOR UPDATE`;
    const order = await tx.purchaseOrder.findUniqueOrThrow({
      where: { id: found.id },
      select: {
        status: true,
        _count: { select: { goodsReceipts: true } },
        invoices: { where: { number: invoice.number }, select: { id: true } },
      },
    });
    if (!BILLABLE.includes(order.status) || order._count.goodsReceipts === 0) {
      throw new InvoiceError(
        'INVOICE_PO_NOT_RECEIVED',
        `${poNumber} belum dikirim ke pemasok atau belum punya penerimaan barang.`,
      );
    }
    if (order.invoices.length > 0) {
      throw new InvoiceError(
        'INVOICE_DUPLICATE',
        `Tagihan ${invoice.number} untuk ${poNumber} sudah dicatat.`,
      );
    }
    return found.id;
  }

  /** Newest first, up to `INVOICE_LIST_LIMIT`. */
  public async findMany(sppgId: string, status?: InvoiceStatus): Promise<InvoiceSummary[]> {
    const rows = await this.prisma.invoice.findMany({
      where: {
        purchaseOrder: { period: { sppgId } },
        ...(status === undefined ? {} : { status }),
      },
      orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
      take: INVOICE_LIST_LIMIT,
      select: SUMMARY,
    });
    return rows.map((row) => toSummary(row));
  }

  public async findDetail(sppgId: string, id: string): Promise<InvoiceDetail> {
    const row = await this.prisma.invoice.findFirst({
      where: { id, purchaseOrder: { period: { sppgId } } },
      select: { ...SUMMARY, lines: true },
    });
    if (row === null) {
      throw new InvoiceError('INVOICE_NOT_FOUND', `Tagihan ${id} tidak ada.`);
    }
    const lines = InvoiceLinesSchema.parse(row.lines);
    const ingredients = await this.prisma.ingredient.findMany({
      where: { id: { in: lines.map((line) => line.ingredientId) } },
      select: { id: true, code: true, name: true },
    });
    const byId = new Map(ingredients.map((ingredient) => [ingredient.id, ingredient]));
    return {
      ...toSummary(row),
      lines: lines.map(({ ingredientId, ...line }) => ({
        ...line,
        ingredientCode: byId.get(ingredientId)?.code ?? ingredientId,
        ingredientName: byId.get(ingredientId)?.name ?? ingredientId,
      })),
    };
  }

  /** Refuses a bill whose period G5 has locked. */
  public async assertWritable(id: string): Promise<void> {
    await assertOrdersWritable(this.prisma, { invoices: { some: { id } } });
  }

  // ------------------------------------------------ inside a matching transaction

  public async inTransaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(work, { timeout: MATCH_TRANSACTION_MS });
  }

  /**
   * Locks the bills and their orders, orders first: a claim being queued holds
   * the order and then points at the bill, and the other way round would deadlock.
   */
  public async lock(
    tx: Tx,
    { orderIds, invoiceIds }: { orderIds: readonly string[]; invoiceIds: readonly string[] },
  ): Promise<void> {
    if (invoiceIds.length === 0) {
      return;
    }
    await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id IN (${Prisma.join([...new Set(orderIds)])}) ORDER BY id FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id IN (${Prisma.join([...invoiceIds])}) ORDER BY id FOR UPDATE`;
  }

  /** Writes a verdict, and the trail for one that decides something. */
  public async saveMatch(
    tx: Tx,
    invoice: { id: string; number: string; purchaseOrderId: string },
    saved: { result: InvoiceMatchResult; sppgId: string; actor: MatchActor },
  ): Promise<void> {
    const { result, sppgId, actor } = saved;
    const { verdict, payableRupiah } = result;
    const now = this.audit.now();
    await tx.invoice.update({
      where: { id: invoice.id },
      data: {
        matchResult: result,
        // `WAITING` decides nothing, so the status stays what it was.
        ...(verdict === 'MATCHED' ? { status: 'MATCHED' as const, matchedAt: now } : {}),
        ...(verdict === 'DISPUTED' ? { status: 'DISPUTED' as const } : {}),
      },
    });
    if (verdict === 'WAITING') {
      return;
    }
    if (verdict === 'MATCHED') {
      await tx.purchaseOrder.updateMany({
        where: { id: invoice.purchaseOrderId, status: { in: BEFORE_MATCHED } },
        data: { status: 'MATCHED' },
      });
    }
    await this.audit.record(tx, {
      sppgId,
      occurredAt: now,
      actorType: actor.user === null ? 'AGENT' : 'USER',
      actorId: actor.user?.userId ?? null,
      actorRole: actor.user?.role ?? null,
      action: verdict === 'MATCHED' ? 'INVOICE_MATCHED' : 'INVOICE_DISPUTED',
      entityType: 'Invoice',
      entityId: invoice.id,
      runId: actor.runId,
      stepId: null,
      beforeHash: null,
      afterHash: null,
      data: { invoiceId: invoice.id, number: invoice.number, verdict, payableRupiah },
    });
  }
}

/** Who asked for the match: a signed-in person, or the agent in a run. */
export interface MatchActor {
  user: AuthenticatedUser | null;
  runId: string | null;
}

type SummaryRow = Prisma.InvoiceGetPayload<{ select: typeof SUMMARY }>;

function toSummary(row: SummaryRow): InvoiceSummary {
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    poNumber: row.purchaseOrder.number,
    supplierCode: row.purchaseOrder.supplier.code,
    supplierName: row.purchaseOrder.supplier.name,
    amountRupiah: row.amountRupiah.toString(),
    issuedAt: row.issuedAt.toISOString(),
    receivedAt: row.receivedAt.toISOString(),
    matchedAt: row.matchedAt?.toISOString() ?? null,
    matchResult: row.matchResult === null ? null : InvoiceMatchResultSchema.parse(row.matchResult),
  };
}
