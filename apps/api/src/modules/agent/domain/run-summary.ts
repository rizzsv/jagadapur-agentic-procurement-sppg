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

import { formatRupiah, SendPurchaseOrdersResultSchema } from '@dapurjaga/shared';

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
}

export const EMPTY_RUN_FACTS: RunFacts = { allocation: null, verdict: null, queued: null };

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

/** "Terkirim" and its like, unless the sentence says it has not happened. */
const CLAIMS_DELIVERY = /(?<!belum\s+)terkirim|(?:sudah|telah|berhasil)\s+(?:di)?kirim/iu;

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
  if (prose !== '' && !(facts.queued !== null && CLAIMS_DELIVERY.test(prose))) {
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
