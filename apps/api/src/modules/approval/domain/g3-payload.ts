/**
 * The G3 snapshot the Kepala SPPG signs: which delivery came up short, by how
 * much, and what that is worth at the price that was ordered (T-49, PRD.md §6).
 *
 * Built from the database at the request and rebuilt from it before the claim
 * is queued, so nothing here comes from the model.
 *
 * Pure module (ARCHITECTURE.md §3): no clock, no Prisma, no Nest.
 */

import {
  exceedsShareCap,
  formatBasisPoints,
  formatQuantity,
  formatRupiah,
  multiplyRupiahByQuantity,
  parseQuantity,
  parseRupiah,
  serializeQuantity,
  type G3ApprovalPayload,
  type G3PayloadLine,
  type GoodsReceiptLine,
  type GoodsReceiptStatus,
  type PurchaseOrderLine,
  type SupplierClaimReason,
} from '@dapurjaga/shared';

import { ApprovalError } from './errors.js';

export interface G3Receipt {
  id: string;
  status: GoodsReceiptStatus;
  receivedAt: Date;
  poNumber: string;
  supplierCode: string;
  supplierName: string;
  invoiceNumber: string | null;
  lines: readonly GoodsReceiptLine[];
  orderLines: readonly Pick<PurchaseOrderLine, 'ingredientId' | 'unit' | 'unitPriceRupiah'>[];
  /** Status of the claim this delivery already has, a failed one aside. */
  activeClaimStatus: string | null;
}

export interface G3PayloadInput {
  /** One order number or receipt id, as the agent named it. */
  targets: readonly string[];
  /** The deliveries that target covers in this kitchen. */
  receipts: readonly G3Receipt[];
  ingredients: Readonly<Record<string, { code: string; name: string }>>;
  toleranceBasisPoints: bigint;
  ruleConfigVersion: number;
  /** True before queueing: whatever no longer fits has then changed since. */
  isRebuild: boolean;
}

type NamedLine = G3PayloadLine & { name: string };

export function buildG3Payload(input: G3PayloadInput): {
  payload: G3ApprovalPayload;
  summary: string;
} {
  const { receipt, named } = selectClaimable(input);
  const kind = named.some((line) => line.kind === 'RETURN') ? 'RETURN' : 'CREDIT_NOTE';
  const total = named.reduce((sum, line) => sum + parseRupiah(line.claimRupiah), 0n);
  const verb = kind === 'RETURN' ? 'Retur ke' : 'Potong tagihan';
  return {
    payload: {
      gate: 'G3',
      poNumber: receipt.poNumber,
      goodsReceiptId: receipt.id,
      receivedAt: receipt.receivedAt.toISOString(),
      supplierCode: receipt.supplierCode,
      supplierName: receipt.supplierName,
      invoiceNumber: receipt.invoiceNumber,
      kind,
      lines: named.map(({ name: _name, ...line }) => line),
      totalClaimRupiah: total.toString(),
      toleranceBasisPoints: Number(input.toleranceBasisPoints),
      ruleConfigVersion: input.ruleConfigVersion,
    },
    summary: `G3 · ${verb} ${receipt.supplierCode} ${formatRupiah(total)}, ${describe(named)}`,
  };
}

/** The oldest delivery of the target with something left to claim. */
function selectClaimable(input: G3PayloadInput): { receipt: G3Receipt; named: NamedLine[] } {
  const refuse = (problem: string): ApprovalError =>
    input.isRebuild
      ? new ApprovalError(
          'APPROVAL_HASH_MISMATCH',
          `Penerimaan berubah setelah disetujui: ${problem}. Minta persetujuan ulang.`,
        )
      : new ApprovalError(
          'APPROVAL_TARGET_EMPTY',
          `Tidak ada yang bisa diklaim di G3: ${problem}.`,
        );

  const [target, ...others] = new Set(input.targets);
  if (target === undefined || others.length > 0) {
    throw refuse('targetIds harus berisi tepat satu nomor PO');
  }
  if (input.receipts.length === 0) {
    throw refuse(`${target} tidak punya penerimaan barang di dapur ini`);
  }
  const open = input.receipts.filter((receipt) => receipt.activeClaimStatus === null);
  if (open.length === 0) {
    const status = input.receipts[0]?.activeClaimStatus ?? '';
    throw refuse(`${target} sudah punya klaim (${status})`);
  }

  const oldestFirst = [...open].sort(
    (left, right) =>
      left.receivedAt.getTime() - right.receivedAt.getTime() || (left.id < right.id ? -1 : 1),
  );
  for (const receipt of oldestFirst) {
    const named = claimLines(receipt, input);
    if (named.length > 0) {
      return { receipt, named };
    }
  }
  throw refuse(
    `tidak ada barang ${target} yang kurang atau rusak di atas toleransi ${formatBasisPoints(input.toleranceBasisPoints)} dan berharga di PO`,
  );
}

/** Every line short by more than the tolerance, in an order no query decides. */
function claimLines(receipt: G3Receipt, input: G3PayloadInput): NamedLine[] {
  const lines: NamedLine[] = [];
  for (const line of receipt.lines) {
    const ordered = parseQuantity(line.orderedQuantity);
    const received = parseQuantity(line.receivedQuantity);
    const short = ordered - received;
    const price = orderedPrice(receipt, line);
    // Compared exactly: a difference at the tolerance is not above it.
    if (price === null || !exceedsShareCap(short, ordered, input.toleranceBasisPoints)) {
      continue;
    }
    const reason = reasonOf(receipt.status, line.note);
    const ingredient = input.ingredients[line.ingredientId];
    const code = ingredient?.code ?? line.ingredientId;
    lines.push({
      ingredientCode: code,
      unit: line.unit,
      orderedQuantity: serializeQuantity(ordered),
      receivedQuantity: serializeQuantity(received),
      shortQuantity: serializeQuantity(short),
      unitPriceRupiah: price.toString(),
      claimRupiah: multiplyRupiahByQuantity(price, short).toString(),
      kind: reason === 'KURANG' ? 'CREDIT_NOTE' : 'RETURN',
      reason,
      note: line.note,
      name: ingredient?.name ?? code,
    });
  }
  const keyOf = (line: NamedLine): string => JSON.stringify(line);
  return lines.sort((left, right) => (keyOf(left) < keyOf(right) ? -1 : 1));
}

/**
 * What one unit was ordered at, or null when the order does not say.
 *
 * A receipt line does not say which order line it belongs to. With two prices
 * for one commodity the lower one is claimed, so a claim is never too high.
 */
function orderedPrice(receipt: G3Receipt, line: GoodsReceiptLine): bigint | null {
  const prices = receipt.orderLines
    .filter(({ ingredientId, unit }) => ingredientId === line.ingredientId && unit === line.unit)
    .map(({ unitPriceRupiah }) => parseRupiah(unitPriceRupiah));
  return prices.reduce<bigint | null>(
    (lowest, price) => (lowest === null || price < lowest ? price : lowest),
    null,
  );
}

/** A line of a damaged or refused delivery counts as that once somebody noted it. */
function reasonOf(status: GoodsReceiptStatus, note: string | null): SupplierClaimReason {
  if (note === null || note.trim() === '') {
    return 'KURANG';
  }
  switch (status) {
    case 'DAMAGED':
      return 'RUSAK';
    case 'REJECTED':
      return 'DITOLAK';
    default:
      return 'KURANG';
  }
}

function describe(lines: readonly NamedLine[]): string {
  const largest = lines.reduce((top, line) =>
    parseRupiah(line.claimRupiah) > parseRupiah(top.claimRupiah) ? line : top,
  );
  const quantity = formatQuantity(parseQuantity(largest.shortQuantity), largest.unit.toLowerCase());
  const rest = lines.length === 1 ? '' : ` dan ${String(lines.length - 1)} bahan lain`;
  return `${largest.name.toLowerCase()} ${largest.reason.toLowerCase()} ${quantity}${rest}`;
}
