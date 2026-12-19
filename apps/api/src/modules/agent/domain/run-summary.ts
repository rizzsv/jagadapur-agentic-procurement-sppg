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
}

export const EMPTY_RUN_FACTS: RunFacts = { allocation: null, verdict: null };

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

/**
 * The closing summary: what the model said, plus what actually happened.
 *
 * The gate sentence matters for the checkpoint this task ships in. There is no
 * `request_approval` yet (T-38), so a run that ends `NEEDS_EXCEPTION` or
 * `BLOCKED` has *not* finished the job, and a summary that stopped at "selesai"
 * would be telling a Pengawas Keuangan that something is ready to send when it
 * is not.
 */
export function composeRunSummary(modelText: string | null, facts: RunFacts): string {
  const lines: string[] = [];
  const prose = modelText?.trim() ?? '';
  if (prose !== '') {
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
    lines.push(
      'Belanja ini belum bisa dikirim: gerbang persetujuan manusia belum tersedia di versi ini dan menyusul di T-38.',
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
