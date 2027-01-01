/**
 * A bill against its order and what arrived (T-50, PRD.md F4).
 *
 * The total is judged by R7 itself, so the two can never give different figures.
 * What this adds is which line is wrong, and whether a G3 credit note already
 * settles it.
 *
 * Pure module: no Nest, no Prisma, no clock.
 */

import {
  formatRupiah,
  multiplyRupiahByQuantity,
  parseQuantity,
  parseRupiah,
  serializeQuantity,
  serializeRupiah,
  type G3PayloadLine,
  type InvoiceLine,
  type InvoiceMatchLine,
  type InvoiceMatchResult,
  type PurchaseOrderLine,
  type RuleResult,
  type SupplierClaimKind,
  type SupplierClaimStatus,
} from '@dapurjaga/shared';

import { evaluateR7 } from '../../rules/domain/compliance/r7-invoice-variance.js';
import type { RuleParams } from '../../rules/domain/rule-params.js';

import {
  goodsKey,
  orderedPrices,
  valueReceived,
  type PricedLine,
  type ReceivedLine,
} from './received-value.js';

export type BilledLine = Pick<
  InvoiceLine,
  'ingredientId' | 'unit' | 'quantity' | 'unitPriceRupiah'
>;

/** A claim on one of the order's deliveries. */
export interface MatchClaim {
  id: string;
  kind: SupplierClaimKind;
  status: SupplierClaimStatus;
  amountRupiah: bigint;
  /** The bill the claim was about, when it named one. */
  invoiceId: string | null;
  /** What was missing, as signed at G3. */
  lines: readonly Pick<G3PayloadLine, 'ingredientCode' | 'unit' | 'shortQuantity'>[];
}

export interface ThreeWayMatchInput {
  invoice: { id: string; purchaseOrderId: string; supplierId: string };
  amountRupiah: bigint;
  invoiceLines: readonly BilledLine[];
  poNumber: string;
  orderedLines: readonly (PricedLine & Pick<PurchaseOrderLine, 'quantity'>)[];
  /** Every delivery of the order, together. */
  receiptLines: readonly ReceivedLine[];
  /** Lines of the order's other bills that are already matched or paid. */
  billedElsewhere: readonly Pick<BilledLine, 'ingredientId' | 'unit' | 'quantity'>[];
  claims: readonly MatchClaim[];
  /** Claims that already settled another bill. One credit is given once. */
  usedClaimIds: readonly string[];
  ingredientCodes: ReadonlyMap<string, string>;
  params: RuleParams;
  ruleConfigVersion: number;
}

/** Whether an invoice's match is final: paid, or on its way to being paid. */
export const isSettled = (status: string): boolean => status === 'MATCHED' || status === 'PAID';

/** What the lines and the total amount to, before it is written down. */
type Judgement = Pick<InvoiceMatchResult, 'verdict' | 'reasons'> & {
  credit?: MatchClaim;
};

export function matchInvoice(input: ThreeWayMatchInput): InvoiceMatchResult {
  const supportedValue = valueReceived(input.orderedLines, input.receiptLines);
  const r7 = judgeTotal(input, input.amountRupiah, supportedValue);
  const { lines, billedTwice } = matchLines(input);
  const { verdict, reasons, credit } = judge({ input, lines, billedTwice, supportedValue, r7 });
  const creditRupiah = credit?.amountRupiah ?? 0n;
  const factOf = (name: string): string => r7.facts[name] ?? '0';

  return {
    version: 1,
    verdict,
    lines,
    invoiceAmountRupiah: factOf('invoiceAmountRupiah'),
    supportedValueRupiah: factOf('receivedValueRupiah'),
    differenceRupiah: factOf('differenceRupiah'),
    toleranceBasisPoints: factOf('toleranceBasisPoints'),
    ruleConfigVersion: input.ruleConfigVersion,
    claimId: credit?.id ?? null,
    creditRupiah: serializeRupiah(creditRupiah),
    payableRupiah: serializeRupiah(verdict === 'MATCHED' ? input.amountRupiah - creditRupiah : 0n),
    reasons,
  };
}

/** R7 over one amount: the bill as sent, or what is left of it after a credit. */
function judgeTotal(
  { invoice, params }: ThreeWayMatchInput,
  amountRupiah: bigint,
  receivedValueRupiah: bigint,
): RuleResult {
  const [result] = evaluateR7(
    [
      {
        invoiceId: invoice.id,
        poDraftId: invoice.purchaseOrderId,
        supplierId: invoice.supplierId,
        amountRupiah,
        receivedValueRupiah,
      },
    ],
    params,
  );
  if (result === undefined) {
    throw new Error('R7 tidak memberi hasil untuk satu tagihan.');
  }
  return result;
}

function matchLines(input: ThreeWayMatchInput): {
  lines: InvoiceMatchLine[];
  billedTwice: boolean;
} {
  const prices = orderedPrices(input.orderedLines);
  const ordered = quantities(input.orderedLines);
  const elsewhere = quantities(input.billedElsewhere);
  const billed = quantities(input.invoiceLines);
  const received = quantities(
    input.receiptLines.map((line) => ({ ...line, quantity: line.receivedQuantity })),
  );

  let billedTwice = false;
  const lines = [...groupByGoods(input.invoiceLines)].map(([key, group]): InvoiceMatchLine => {
    const [{ ingredientId, unit }] = group;
    const price = prices.get(key) ?? null;
    const highest = group
      .map((line) => parseRupiah(line.unitPriceRupiah))
      .reduce((left, right) => (left > right ? left : right));
    const quantity = billed.get(key) ?? 0n;
    const arrived = received.get(key) ?? 0n;

    let status: InvoiceMatchLine['status'] = 'OK';
    if (price === null) {
      status = 'NOT_ORDERED';
    } else if (highest > price) {
      status = 'PRICE_ABOVE_PO';
    } else if (quantity + (elsewhere.get(key) ?? 0n) > arrived) {
      status = 'QTY_ABOVE_RECEIVED';
      billedTwice ||= elsewhere.has(key);
    }
    return {
      ingredientCode: input.ingredientCodes.get(ingredientId) ?? ingredientId,
      unit,
      orderedQuantity: serializeQuantity(ordered.get(key) ?? 0n),
      receivedQuantity: serializeQuantity(arrived),
      invoicedQuantity: serializeQuantity(quantity),
      poUnitPriceRupiah: price === null ? null : serializeRupiah(price),
      invoiceUnitPriceRupiah: serializeRupiah(highest),
      status,
    };
  });
  return { lines, billedTwice };
}

function judge(request: {
  input: ThreeWayMatchInput;
  lines: readonly InvoiceMatchLine[];
  billedTwice: boolean;
  supportedValue: bigint;
  r7: RuleResult;
}): Judgement {
  const { input, lines, billedTwice, supportedValue, r7 } = request;
  const held = r7.outcome === 'HOLD';
  const difference = formatRupiah(input.amountRupiah - supportedValue);

  if (lines.every(({ status }) => status === 'OK') && !held) {
    return {
      verdict: 'MATCHED',
      reasons:
        r7.outcome === 'WARN'
          ? [`Total tagihan ${difference} di atas nilai barang diterima, masih di dalam toleransi.`]
          : [],
    };
  }

  const reasons = lines.flatMap((line) => describeLine(line));
  // Nothing a claim for missing goods could settle.
  if (lines.some(({ status }) => status === 'PRICE_ABOVE_PO' || status === 'NOT_ORDERED')) {
    return { verdict: 'DISPUTED', reasons };
  }
  if (held) {
    reasons.push(`Total tagihan ${difference} di atas nilai barang diterima, melebihi toleransi.`);
  }
  if (billedTwice) {
    reasons.push('Barang yang sama sudah ditagih di tagihan lain untuk PO ini.');
    return { verdict: 'DISPUTED', reasons };
  }
  return judgeClaims({ input, lines, held, reasons });
}

/** Only a quantity is wrong: a credit note the supplier has may settle it. */
function judgeClaims(request: {
  input: ThreeWayMatchInput;
  lines: readonly InvoiceMatchLine[];
  held: boolean;
  reasons: string[];
}): Judgement {
  const { input, lines, held, reasons } = request;
  const active = input.claims.filter(({ status }) => status !== 'FAILED');
  if (active.some(({ status }) => status === 'QUEUED')) {
    return {
      verdict: 'WAITING',
      reasons: [...reasons, 'klaim G3 belum diterima portal, cocokkan lagi nanti'],
    };
  }

  const credit = active.find((claim) => settles(claim, input, lines));
  if (credit !== undefined) {
    return {
      verdict: 'MATCHED',
      credit,
      reasons: [
        ...reasons,
        `Selisih ditutup potongan klaim G3 ${formatRupiah(credit.amountRupiah)}.`,
      ],
    };
  }

  let advice = `ajukan klaim G3 untuk ${input.poNumber}`;
  if (active.length > 0) {
    advice = `klaim G3 untuk ${input.poNumber} sudah terkirim, tetapi tidak menutup selisih tagihan ini`;
  } else if (!held) {
    // G3 refuses a shortage inside the tolerance, so a claim is no way out.
    advice = `selisihnya terlalu kecil untuk klaim G3; minta pemasok memperbaiki tagihan ${input.poNumber}`;
  }
  return { verdict: 'DISPUTED', reasons: [...reasons, advice] };
}

/**
 * Whether a credit note closes what this bill charges too much.
 *
 * Held against this bill's own goods and not the whole order: the credit has to
 * be for the goods that were over-billed, and what other goods were worth must
 * not hide a shortage here. Both the money and the quantity must fit.
 */
function settles(
  claim: MatchClaim,
  input: ThreeWayMatchInput,
  lines: readonly InvoiceMatchLine[],
): boolean {
  if (
    claim.kind !== 'CREDIT_NOTE' ||
    (claim.invoiceId !== null && claim.invoiceId !== input.invoice.id) ||
    input.usedClaimIds.includes(claim.id) ||
    claim.amountRupiah >= input.amountRupiah
  ) {
    return false;
  }
  let supported = 0n;
  let covered = 0n;
  for (const line of lines) {
    const price = parseRupiah(line.poUnitPriceRupiah ?? '0');
    const billed = parseQuantity(line.invoicedQuantity);
    const arrived = parseQuantity(line.receivedQuantity);
    const claimed = claim.lines
      .filter(
        ({ ingredientCode, unit }) => ingredientCode === line.ingredientCode && unit === line.unit,
      )
      .reduce((sum, { shortQuantity }) => sum + parseQuantity(shortQuantity), 0n);
    const excess = billed > arrived ? billed - arrived : 0n;
    supported += multiplyRupiahByQuantity(price, billed - excess);
    covered += multiplyRupiahByQuantity(price, claimed < excess ? claimed : excess);
  }
  return (
    covered > 0n &&
    [claim.amountRupiah, covered].every(
      (credit) => judgeTotal(input, input.amountRupiah - credit, supported).outcome !== 'HOLD',
    )
  );
}

/** Our own codes and figures only, never a name the supplier wrote. */
function describeLine(line: InvoiceMatchLine): string[] {
  switch (line.status) {
    case 'OK':
      return [];
    case 'NOT_ORDERED':
      return [`${line.ingredientCode} (${line.unit}) tidak ada di PO.`];
    case 'PRICE_ABOVE_PO':
      return [
        `Harga ${line.ingredientCode} ${formatRupiah(line.invoiceUnitPriceRupiah)}, di atas harga PO ${formatRupiah(line.poUnitPriceRupiah ?? '0')}.`,
      ];
    case 'QTY_ABOVE_RECEIVED':
      return [
        `${line.ingredientCode} ditagih ${line.invoicedQuantity} ${line.unit}, diterima ${line.receivedQuantity} ${line.unit}.`,
      ];
  }
}

function quantities(
  lines: readonly Pick<BilledLine, 'ingredientId' | 'unit' | 'quantity'>[],
): Map<string, bigint> {
  const totals = new Map<string, bigint>();
  for (const line of lines) {
    const key = goodsKey(line);
    totals.set(key, (totals.get(key) ?? 0n) + parseQuantity(line.quantity));
  }
  return totals;
}

function groupByGoods(lines: readonly BilledLine[]): Map<string, [BilledLine, ...BilledLine[]]> {
  const groups = new Map<string, [BilledLine, ...BilledLine[]]>();
  for (const line of lines) {
    const group = groups.get(goodsKey(line));
    if (group === undefined) {
      groups.set(goodsKey(line), [line]);
    } else {
      group.push(line);
    }
  }
  return groups;
}
