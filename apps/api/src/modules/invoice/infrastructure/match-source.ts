import {
  GoodsReceiptLinesSchema,
  InvoiceLinesSchema,
  InvoiceMatchResultSchema,
  PurchaseOrderLinesSchema,
} from '@dapurjaga/shared';

import type { InvoiceStatus, Prisma } from '../../../generated/prisma/client.js';
import { isSettled, type ThreeWayMatchInput } from '../domain/three-way-match.js';

/** Everything matching one bill reads, except the claims and the rules. */
export interface MatchSource {
  id: string;
  number: string;
  status: InvoiceStatus;
  matchResult: unknown;
  /** The bill's lines as stored, for what the supplier wrote on them. */
  lines: unknown;
  purchaseOrderId: string;
  goodsReceiptIds: string[];
  input: Omit<ThreeWayMatchInput, 'claims' | 'params' | 'ruleConfigVersion'>;
}

/**
 * Reads bills with their orders, deliveries and sibling bills.
 *
 * A plain function, so `match:stats` can use it without Nest.
 */
export async function findMatchSources(
  client: Pick<Prisma.TransactionClient, 'invoice' | 'ingredient'>,
  where: Prisma.InvoiceWhereInput,
): Promise<MatchSource[]> {
  const rows = await client.invoice.findMany({
    where,
    orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      number: true,
      status: true,
      amountRupiah: true,
      lines: true,
      matchResult: true,
      purchaseOrder: {
        select: {
          id: true,
          number: true,
          supplierId: true,
          lines: true,
          goodsReceipts: { orderBy: { receivedAt: 'asc' }, select: { id: true, lines: true } },
          invoices: { select: { id: true, status: true, lines: true, matchResult: true } },
        },
      },
    },
  });

  const parsed = rows.map(({ purchaseOrder: order, ...row }) => ({
    row,
    order,
    invoiceLines: InvoiceLinesSchema.parse(row.lines),
  }));
  const ingredients = await client.ingredient.findMany({
    where: {
      id: {
        in: [
          ...new Set(
            parsed.flatMap(({ invoiceLines }) => invoiceLines.map((line) => line.ingredientId)),
          ),
        ],
      },
    },
    select: { id: true, code: true },
  });
  const ingredientCodes = new Map(ingredients.map(({ id, code }) => [id, code]));

  return parsed.map(({ row, order, invoiceLines }) => {
    const settled = order.invoices.filter(({ id, status }) => id !== row.id && isSettled(status));
    return {
      id: row.id,
      number: row.number,
      status: row.status,
      matchResult: row.matchResult,
      lines: row.lines,
      purchaseOrderId: order.id,
      goodsReceiptIds: order.goodsReceipts.map(({ id }) => id),
      input: {
        invoice: { id: row.id, purchaseOrderId: order.id, supplierId: order.supplierId },
        amountRupiah: row.amountRupiah,
        invoiceLines,
        poNumber: order.number,
        orderedLines: PurchaseOrderLinesSchema.parse(order.lines),
        receiptLines: order.goodsReceipts.flatMap(({ lines }) =>
          GoodsReceiptLinesSchema.parse(lines),
        ),
        billedElsewhere: settled.flatMap(({ lines }) => InvoiceLinesSchema.parse(lines)),
        usedClaimIds: settled.flatMap(
          ({ matchResult }) =>
            InvoiceMatchResultSchema.nullable().parse(matchResult)?.claimId ?? [],
        ),
        ingredientCodes,
      },
    };
  });
}
