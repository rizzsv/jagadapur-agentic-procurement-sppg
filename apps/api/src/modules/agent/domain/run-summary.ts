/**
 * The facts a run closes with (T-32, decision 7).
 *
 * The model writes the prose; these two numbers are not prose. An allocation
 * that came out `INFEASIBLE` and a rule check that came out `BLOCKED` are the
 * difference between "belanja siap" and "belanja tidak bisa dijalankan", and a
 * summary that got them from the model's memory of its own tool calls would be
 * a summary that can be wrong (AI_AGENT.md §7).
 *
 * So they are read out of the tool results as they arrive, and appended to
 * whatever the model wrote.
 *
 * Pure module.
 */

import {
  formatRupiah,
  LockPeriodResultSchema,
  MatchInvoiceResultSchema,
  ProposeReturnResultSchema,
  SchedulePaymentResultSchema,
  SendPurchaseOrdersResultSchema,
  type ApprovalPayload,
  type ProposeReturnResult,
  type SchedulePaymentResult,
} from '@dapurjaga/shared';

import { describeLock, type LockFacts } from './close-run.js';
import { describeClaim, type ClaimOutcome } from './claim-run.js';
import { addMatches, describeMatches, type MatchFacts } from './match-run.js';
import { describePayments, type PaymentOutcome } from './payment-run.js';

/** What the last `allocate_suppliers` returned, as far as the panel cares. */
export interface AllocationFacts {
  status: string;
  supplierCount: number;
  maxShareBasisPoints: string;
  needsExceptionCount: number;
  poDraftCount: number;
}

export interface RunFacts {
  allocation: AllocationFacts | null;
  /** The verdict of the last `check_compliance` call. */
  verdict: string | null;
  /** What `send_purchase_orders` put in the outbox, or null before it has. */
  queued: { orderCount: number; totalRupiah: bigint } | null;
  /** What `schedule_payment` queued, and where each payment stood at the end. */
  payments: { queued: SchedulePaymentResult; outcomes: readonly PaymentOutcome[] } | null;
  /** What `propose_return` queued, and where the claim stood at the end. */
  claim: {
    queued: Pick<ProposeReturnResult, 'kind' | 'totalClaimRupiah'>;
    outcome: ClaimOutcome | null;
  } | null;
  /** The bills `match_invoice` looked at, and where each stood at the end. */
  matching: MatchFacts | null;
  /** The period `lock_period` closed, as its row stood at the end. */
  locked: LockFacts | null;
}

export const EMPTY_RUN_FACTS: RunFacts = {
  allocation: null,
  verdict: null,
  queued: null,
  payments: null,
  claim: null,
  matching: null,
  locked: null,
};

/** Reads the allocation summary out of a tool result, or null. */
export function readAllocationFacts(result: unknown): AllocationFacts | null {
  if (!isRecord(result)) {
    return null;
  }
  const metrics = isRecord(result.metrics) ? result.metrics : {};
  const status = result.status;
  if (typeof status !== 'string') {
    return null;
  }
  return {
    status,
    supplierCount: readNumber(metrics.supplierCount),
    maxShareBasisPoints:
      typeof metrics.maxShareBasisPoints === 'string' ? metrics.maxShareBasisPoints : '0',
    needsExceptionCount: readNumber(result.needsExceptionCount),
    poDraftCount: readNumber(result.poDraftCount),
  };
}

/** Reads the compliance verdict out of a tool result, or null. */
export function readVerdict(result: unknown): string | null {
  if (!isRecord(result)) {
    return null;
  }
  return typeof result.verdict === 'string' ? result.verdict : null;
}

/** Reads what was queued out of a `send_purchase_orders` result, or null. */
export function readQueuedOrders(result: unknown): RunFacts['queued'] {
  const parsed = SendPurchaseOrdersResultSchema.safeParse(result);
  return parsed.success
    ? { orderCount: parsed.data.queuedCount, totalRupiah: BigInt(parsed.data.totalRupiah) }
    : null;
}

/** Reads what a `schedule_payment` result queued, or null. */
export function readQueuedPayments(result: unknown): RunFacts['payments'] {
  const parsed = SchedulePaymentResultSchema.safeParse(result);
  return parsed.success ? { queued: parsed.data, outcomes: [] } : null;
}

/** Reads what a `propose_return` result queued, or null. */
export function readQueuedClaim(result: unknown): RunFacts['claim'] {
  const parsed = ProposeReturnResultSchema.safeParse(result);
  return parsed.success ? { queued: parsed.data, outcome: null } : null;
}

/** Reads what a `lock_period` result locked, or null. */
export function readLock(result: unknown): RunFacts['locked'] {
  const parsed = LockPeriodResultSchema.safeParse(result);
  return parsed.success ? { ...parsed.data, isLocked: false } : null;
}

/** Adds what a `match_invoice` result matched; unreadable, nothing is added. */
export function readMatches(known: MatchFacts | null, result: unknown): MatchFacts | null {
  const parsed = MatchInvoiceResultSchema.safeParse(result);
  return parsed.success ? addMatches(known, parsed.data) : known;
}

/**
 * What a used approval put in the outbox, or null for a gate that sends nothing.
 *
 * The approval is used up in the transaction that queues, so its signed payload
 * says what was queued even when the process died before recording the call.
 */
export function readUsedApproval(
  payload: ApprovalPayload | null | undefined,
): Partial<RunFacts> | null {
  if (payload?.gate === 'G1') {
    return {
      queued: { orderCount: payload.orderCount, totalRupiah: BigInt(payload.grandTotalRupiah) },
    };
  }
  if (payload?.gate === 'G3') {
    const { kind, totalClaimRupiah } = payload;
    return { claim: { queued: { kind, totalClaimRupiah }, outcome: null } };
  }
  if (payload?.gate === 'G4') {
    const { invoiceCount, totalRupiah, scheduledFor, invoices } = payload;
    const payments = invoices.map(({ invoiceId, number, supplierCode, amountRupiah }) => ({
      invoiceId,
      invoiceNumber: number,
      supplierCode,
      amountRupiah,
    }));
    return {
      payments: {
        queued: { queuedCount: invoiceCount, totalRupiah, scheduledFor, payments },
        outcomes: [],
      },
    };
  }
  if (payload?.gate === 'G5') {
    const { periodSequence, realisasiRupiah, carryOutRupiah, exceptions } = payload.report;
    const exceptionCount = exceptions.length;
    return {
      locked: { periodSequence, realisasiRupiah, carryOutRupiah, exceptionCount, isLocked: false },
    };
  }
  return null;
}

/** "Terkirim" and its like, unless the sentence says it has not happened. */
const CLAIMS_DELIVERY = /(?<!belum\s+)terkirim|(?:sudah|telah|berhasil)\s+(?:di)?kirim/iu;

/** The same for money: only the `Payment` rows may say it was paid. */
const CLAIMS_PAID =
  /(?<!belum\s+)(?:terbayar|dibayar|lunas|diterima)|(?:sudah|telah|berhasil)\s+(?:di)?(?:bayar|proses)/iu;

/** Matching a bill pays nothing. Goods may well be "diterima" here. */
const CLAIMS_BILL_PAID =
  /(?<!belum\s+)(?:terbayar|lunas)|(?:sudah|telah|berhasil)\s+(?:di)?bayar/iu;

/** And for a claim: only the `SupplierClaim` row may say the supplier has it. */
const CLAIMS_ACCEPTED =
  /(?<!belum\s+)(?:terkirim|(?:diterima|disetujui)\s+(?:oleh\s+)?(?:portal|pemasok))|(?:sudah|telah|berhasil)\s+(?:dikirim|diterima|dipotong|diretur)/iu;

/** And for a period: only its row may say that it is locked. */
const CLAIMS_LOCKED = /(?<!belum\s+)(?:terkunci|dikunci|ditutup|tertutup)/iu;

/**
 * The closing summary: what the model said, plus what actually happened.
 *
 * A run whose last check said `NEEDS_EXCEPTION` or `BLOCKED` has *not* finished
 * the job, and a summary that stopped at "selesai" would be telling a Pengawas
 * Keuangan that something is ready to send when it is not.
 *
 * Nor is a queued order a sent one. When the run closes no supplier has
 * confirmed anything, so prose that says otherwise is left out: a prompt can
 * ask for the right word, only this can guarantee it (T-39).
 */
export function composeRunSummary(modelText: string | null, facts: RunFacts): string {
  const lines: string[] = [];
  const prose = modelText?.trim() ?? '';
  const overclaims =
    (facts.queued !== null && CLAIMS_DELIVERY.test(prose)) ||
    (facts.payments !== null && CLAIMS_PAID.test(prose)) ||
    (facts.claim !== null && CLAIMS_ACCEPTED.test(prose)) ||
    (facts.matching !== null && CLAIMS_BILL_PAID.test(prose)) ||
    (facts.locked?.isLocked === false && CLAIMS_LOCKED.test(prose));
  if (prose !== '' && !overclaims) {
    lines.push(prose);
  }

  if (facts.allocation !== null) {
    const allocation = facts.allocation;
    lines.push(
      `Alokasi: ${allocation.status}, ${String(allocation.supplierCount)} pemasok, pangsa terbesar ${allocation.maxShareBasisPoints} basis poin, ${String(allocation.poDraftCount)} draf PO, ${String(allocation.needsExceptionCount)} baris butuh pengecualian harga.`,
    );
  }
  if (facts.verdict !== null) {
    lines.push(`Pemeriksaan aturan terakhir: ${facts.verdict}.`);
  }
  if (facts.verdict === 'NEEDS_EXCEPTION' || facts.verdict === 'BLOCKED') {
    lines.push('Belanja ini belum bisa dikirim: pemeriksaan aturan belum lolos.');
  }
  if (facts.queued !== null) {
    lines.push(
      `Pengiriman: ${String(facts.queued.orderCount)} PO masuk antrean kirim ke pemasok, total ${formatRupiah(facts.queued.totalRupiah)}. Konfirmasi pemasok menyusul.`,
    );
  }
  if (facts.matching !== null && facts.matching.outcomes.length > 0) {
    lines.push(...describeMatches(facts.matching));
  }
  if (facts.payments !== null) {
    lines.push(...describePayments(facts.payments.queued, facts.payments.outcomes));
  }
  if (facts.claim !== null) {
    lines.push(describeClaim(facts.claim.queued, facts.claim.outcome));
  }
  if (facts.locked !== null) {
    lines.push(describeLock(facts.locked));
  }
  if (lines.length === 0) {
    lines.push('Run selesai tanpa ringkasan dari model.');
  }
  return lines.join('\n');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}
