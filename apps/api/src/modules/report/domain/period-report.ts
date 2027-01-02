/**
 * The report of one period, computed from its rows (T-51, PRD.md F5).
 *
 * The draft, the G5 payload and the rebuild before locking all come from here,
 * so what was signed and what is locked are one computation. The same rows give
 * the same `reportHash` in whatever order a query returns them.
 *
 * Pure module (ARCHITECTURE.md §3): no clock, no Prisma, no Nest.
 */

import {
  cleanUntrusted,
  DISPUTE_OPEN_LABEL,
  G2ApprovalPayloadSchema,
  INVOICE_NUMBER_MAX_LENGTH,
  parseQuantity,
  type AgentRunStatus,
  type ApprovalStatus,
  type GoodsReceiptStatus,
  type InvoiceMatchResult,
  type InvoiceStatus,
  type PaymentStatus,
  type PeriodOpenItem,
  type PeriodReport,
  type PeriodReportContent,
  type PeriodReportException,
  type PurchaseOrderStatus,
  type SupplierClaimKind,
  type SupplierClaimStatus,
} from '@dapurjaga/shared';

import { hashEntity } from '../../audit/domain/hash.js';
import {
  periodBudgetRupiah,
  type DashboardMenuDay,
} from '../../dashboard/domain/period-dashboard.js';
import { wibDateOf } from '../../dashboard/domain/wib.js';
import { computeCarryover } from '../../rules/domain/compliance/r8-carryover.js';

interface NamedSupplier {
  supplierCode: string;
  supplierName: string;
}

export interface ReportOrder {
  id: string;
  number: string;
  status: PurchaseOrderStatus;
  totalRupiah: bigint;
  receiptCount: number;
}

export interface ReportInvoice extends NamedSupplier {
  id: string;
  number: string;
  poNumber: string;
  status: InvoiceStatus;
  amountRupiah: bigint;
  matchResult: InvoiceMatchResult | null;
  payment: {
    id: string;
    status: PaymentStatus;
    amountRupiah: bigint;
    failureReason: string | null;
  } | null;
}

export interface ReportClaim extends NamedSupplier {
  id: string;
  poNumber: string;
  kind: SupplierClaimKind;
  status: SupplierClaimStatus;
  amountRupiah: bigint;
  failureReason: string | null;
}

type ReceiptException = Extract<PeriodReportException, { kind: 'RECEIPT_SHORT' }>;
type WaiverException = Extract<PeriodReportException, { kind: 'G2_WAIVER' }>;

export interface ReportReceipt extends NamedSupplier {
  id: string;
  poNumber: string;
  status: GoodsReceiptStatus;
  notes: string | null;
  lines: ReceiptException['lines'];
}

export interface ReportWaiver {
  id: string;
  runId: string;
  status: ApprovalStatus;
  /** As stored, still unvalidated. */
  payload: unknown;
  decisions: WaiverException['decisions'];
}

/** An outbox row no dispatch has settled yet. */
export interface ReportPendingMessage {
  id: string;
  /** The payment, claim or order it is about. */
  subjectId: string;
  reference: string;
}

export interface PeriodReportInput {
  period: {
    id: string;
    sequence: number;
    startDate: string;
    endDate: string;
    carryInRupiah: bigint;
  };
  ruleConfigVersion: number;
  budgetPerPortionRupiah: Readonly<Record<string, bigint>>;
  maxPortionsPerDay: number;
  menuDays: readonly DashboardMenuDay[];
  orders: readonly ReportOrder[];
  invoices: readonly ReportInvoice[];
  claims: readonly ReportClaim[];
  receipts: readonly ReportReceipt[];
  waivers: readonly ReportWaiver[];
  pendingMessages: readonly ReportPendingMessage[];
  /** Without the runs that close this period: each would change its own hash. */
  runs: readonly { id: string; goal: string; status: AgentRunStatus }[];
}

/**
 * Orders a supplier has been given. Unlike the dashboard's list `APPROVED` is
 * not in it: an order nobody sent was never committed to anyone.
 */
const SENT_ORDER_STATUSES: ReadonlySet<PurchaseOrderStatus> = new Set([
  'SENT',
  'PARTIALLY_RECEIVED',
  'RECEIVED',
  'CLOSED_SHORT',
  'INVOICED',
  'MATCHED',
  'PAID',
]);

const GOAL_LIMIT = 160;
const LISTED_ITEMS = 10;

export function buildPeriodReport(input: PeriodReportInput): PeriodReport {
  const { period } = input;
  const budgetRupiah = periodBudgetRupiah(input);
  const paguRupiah = budgetRupiah + period.carryInRupiah;
  const sentPayments = input.invoices
    .map(({ payment }) => payment)
    .filter((payment) => payment?.status === 'SENT');
  const realisasiRupiah = sum(sentPayments, (payment) => payment?.amountRupiah ?? 0n);
  const { carryoverRupiah, overspendRupiah } = computeCarryover(paguRupiah, realisasiRupiah);

  const content: PeriodReportContent = {
    periodId: period.id,
    periodSequence: period.sequence,
    startDate: period.startDate,
    endDate: period.endDate,
    ruleConfigVersion: input.ruleConfigVersion,
    budgetRupiah: budgetRupiah.toString(),
    carryInRupiah: period.carryInRupiah.toString(),
    paguRupiah: paguRupiah.toString(),
    committedRupiah: sum(
      input.orders.filter(({ status }) => SENT_ORDER_STATUSES.has(status)),
      (order) => order.totalRupiah,
    ).toString(),
    invoicedRupiah: sum(input.invoices, (invoice) => invoice.amountRupiah).toString(),
    claimedRupiah: sum(
      input.claims.filter(({ status }) => status === 'SENT'),
      (claim) => claim.amountRupiah,
    ).toString(),
    realisasiRupiah: realisasiRupiah.toString(),
    carryOutRupiah: carryoverRupiah.toString(),
    overspendRupiah: overspendRupiah.toString(),
    exceptions: listExceptions(input, overspendRupiah),
    openItems: listOpenItems(input),
    runs: inFixedOrder(
      input.runs.map(({ id, goal, status }) => ({ runId: id, goal: clip(goal), status })),
    ),
  };
  return { ...content, reportHash: hashEntity(content) };
}

/** True once the period's last day has passed in Western Indonesian Time. */
export function isPeriodOver(endDate: string, asOf: Date): boolean {
  return endDate < wibDateOf(asOf);
}

/** The open work in one line, for an error message or a stop reason. A number is a supplier's. */
export function describeOpenItems(items: readonly PeriodOpenItem[]): string {
  const listed = items
    .slice(0, LISTED_ITEMS)
    .map((item) => `${cleanUntrusted(item.reference, INVOICE_NUMBER_MAX_LENGTH)}: ${item.detail}`);
  const rest = items.length - listed.length;
  return `${listed.join('; ')}${rest > 0 ? `; dan ${String(rest)} lainnya` : ''}`;
}

function listExceptions(
  input: PeriodReportInput,
  overspendRupiah: bigint,
): PeriodReportException[] {
  const overspend: PeriodReportException[] =
    overspendRupiah > 0n
      ? [{ kind: 'OVERSPEND', overspendRupiah: overspendRupiah.toString() }]
      : [];
  return [
    ...overspend,
    ...inFixedOrder(input.waivers.map(toWaiver)),
    ...inFixedOrder(input.claims.map(toClaim)),
    ...inFixedOrder(input.invoices.filter(({ status }) => status === 'DISPUTED').map(toDispute)),
    ...inFixedOrder(input.invoices.flatMap(toFailedPayment)),
    ...inFixedOrder(input.receipts.flatMap(toShortReceipt)),
  ];
}

function toWaiver(waiver: ReportWaiver): PeriodReportException {
  const parsed = G2ApprovalPayloadSchema.safeParse(waiver.payload);
  const findings = parsed.success ? parsed.data.exceptions : [];
  return {
    kind: 'G2_WAIVER',
    approvalId: waiver.id,
    runId: waiver.runId,
    status: waiver.status,
    decisions: waiver.decisions,
    findings: findings.map(({ rule, code, requestedReason, priceComparison: price }) => ({
      rule,
      code,
      requestedReason,
      price:
        price === undefined
          ? null
          : {
              supplierCode: price.supplierCode,
              unit: price.unit,
              unitPriceRupiah: price.unitPriceRupiah,
              referencePriceRupiah: price.referencePriceRupiah,
              excessTotalRupiah: price.excessTotalRupiah,
            },
    })),
  };
}

function toClaim(claim: ReportClaim): PeriodReportException {
  return {
    kind: 'G3_CLAIM',
    claimId: claim.id,
    poNumber: claim.poNumber,
    supplierCode: claim.supplierCode,
    supplierName: claim.supplierName,
    claimKind: claim.kind,
    status: claim.status,
    amountRupiah: claim.amountRupiah.toString(),
    failureReason: claim.failureReason,
  };
}

function toDispute(invoice: ReportInvoice): PeriodReportException {
  return {
    kind: 'INVOICE_DISPUTED',
    invoiceId: invoice.id,
    number: invoice.number,
    poNumber: invoice.poNumber,
    supplierCode: invoice.supplierCode,
    supplierName: invoice.supplierName,
    amountRupiah: invoice.amountRupiah.toString(),
    reasons: invoice.matchResult?.reasons ?? [],
    label: DISPUTE_OPEN_LABEL,
  };
}

function toFailedPayment({ payment, ...invoice }: ReportInvoice): PeriodReportException[] {
  if (payment?.status !== 'FAILED') {
    return [];
  }
  return [
    {
      kind: 'PAYMENT_FAILED',
      paymentId: payment.id,
      invoiceNumber: invoice.number,
      poNumber: invoice.poNumber,
      supplierCode: invoice.supplierCode,
      amountRupiah: payment.amountRupiah.toString(),
      failureReason: payment.failureReason,
    },
  ];
}

function toShortReceipt(receipt: ReportReceipt): PeriodReportException[] {
  if (receipt.status === 'COMPLETE') {
    return [];
  }
  return [
    {
      kind: 'RECEIPT_SHORT',
      goodsReceiptId: receipt.id,
      poNumber: receipt.poNumber,
      supplierCode: receipt.supplierCode,
      supplierName: receipt.supplierName,
      status: receipt.status,
      notes: receipt.notes,
      lines: receipt.lines.filter(
        (line) =>
          line.note !== null ||
          parseQuantity(line.orderedQuantity) !== parseQuantity(line.receivedQuantity),
      ),
    },
  ];
}

function listOpenItems(input: PeriodReportInput): PeriodOpenItem[] {
  const items: PeriodOpenItem[] = input.invoices.flatMap(openInvoice);
  const named = new Set<string>();
  for (const { payment } of input.invoices) {
    if (payment?.status === 'SCHEDULED') {
      named.add(payment.id);
    }
  }
  for (const claim of input.claims) {
    if (claim.status === 'QUEUED') {
      named.add(claim.id);
      items.push({
        code: 'CLAIM_NOT_SENT',
        reference: claim.poNumber,
        detail: 'klaim ke pemasok belum terkirim',
      });
    }
  }
  for (const message of input.pendingMessages) {
    // A payment or a claim in the queue is already listed as itself.
    if (!named.has(message.subjectId)) {
      items.push({
        code: 'OUTBOX_NOT_SENT',
        reference: message.reference,
        detail: 'pesan keluar belum terkirim',
      });
    }
  }
  for (const order of input.orders) {
    if (order.status === 'SENT' && order.receiptCount === 0) {
      items.push({
        code: 'ORDER_NOT_RECEIVED',
        reference: order.number,
        detail: 'PO terkirim tanpa penerimaan barang',
      });
    }
  }
  return inFixedOrder(items);
}

/** A disputed bill is not here: it is an exception that stays on record. */
function openInvoice({ number, status, payment }: ReportInvoice): PeriodOpenItem[] {
  if (payment?.status === 'SCHEDULED') {
    return [
      { code: 'PAYMENT_NOT_SENT', reference: number, detail: 'pembayaran belum diterima bank' },
    ];
  }
  if (status === 'RECEIVED') {
    return [{ code: 'INVOICE_NOT_MATCHED', reference: number, detail: 'tagihan belum dicocokkan' }];
  }
  if (status === 'MATCHED' && payment?.status !== 'SENT') {
    return [
      { code: 'INVOICE_NOT_PAID', reference: number, detail: 'tagihan cocok tetapi belum dibayar' },
    ];
  }
  return [];
}

/** By content, so the order rows were read in never reaches the hash. */
function inFixedOrder<T>(rows: readonly T[]): T[] {
  return rows
    .map((row) => ({ row, key: JSON.stringify(row) }))
    .sort((left, right) => (left.key < right.key ? -1 : left.key > right.key ? 1 : 0))
    .map(({ row }) => row);
}

function sum<T>(rows: readonly T[], amountOf: (row: T) => bigint): bigint {
  return rows.reduce((total, row) => total + amountOf(row), 0n);
}

function clip(goal: string): string {
  return goal.length > GOAL_LIMIT ? `${goal.slice(0, GOAL_LIMIT - 1)}…` : goal;
}
