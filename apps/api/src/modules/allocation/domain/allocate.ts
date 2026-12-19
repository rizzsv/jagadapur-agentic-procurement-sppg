/**
 * The supplier solver (T-31, F2: "bagi ke >=15 pemasok, prioritas lokal").
 *
 * `allocate(input, params) => AllocationResult`. A pure function: no query, no
 * clock, no model. Given the same requirements, the same offers and the same
 * rule parameters it returns the same lines in the same order, however the
 * input rows happened to be ordered — which is what lets a run be replayed and
 * an allocation be explained after the fact (NFR-3, NFR-5).
 *
 * Greedy with repairs, not linear programming. The objective is not "cheapest":
 * it is "cheap, within every ceiling, spread over enough suppliers, local where
 * possible", and those are lexicographic preferences a human has to be able to
 * read back off the result. A solver whose answer cannot be explained line by
 * line is a solver whose answer cannot be approved at G1.
 *
 * What it will never do:
 *
 *  - plan a line R4 or R9 would refuse — those offers are dropped before
 *    anything is allocated (`screening.ts`), because neither has a way out;
 *  - pay over the HET/HAP ceiling while an offer within it still has the
 *    quantity. Only the fill may reach such an offer, and only once every offer
 *    within the ceiling is exhausted; no repair ever moves value to one, because
 *    trading an R2 breach for an R1 breach swaps a limit that cannot be waived
 *    for one that can and puts a G2 request nobody asked for on the agent's
 *    plate. When there is genuinely nothing else the line is still planned and
 *    marked `needsException: 'R1'`, which is the agent's cue to ask for G2
 *    rather than to quietly re-plan;
 *  - shorten an order to make a ratio look right. If a limit cannot be met the
 *    status is `INFEASIBLE` and the best plan found comes back with it.
 *
 * Pure module: no Nest, no Prisma, no clock (ARCHITECTURE.md §3).
 */

import { shareInBasisPoints, exceedsShareCap } from '@dapurjaga/shared';

import { groupCandidates, isWithinReference, type IngredientCandidates } from './candidates.js';
import { fillRequirements, plannedTotalRupiah } from './fill.js';
import { describeLine, orderTags } from './reason.js';
import { repairLocalShare, repairShareCap, repairSupplierCount } from './repair.js';
import { screenOffers } from './screening.js';
import { amountOf, AllocationState, type DraftEntry } from './state.js';
import type {
  AllocationInput,
  AllocationLine,
  AllocationMetrics,
  AllocationParams,
  AllocationReason,
  AllocationResult,
  AllocationStatus,
  AllocationUnmet,
} from './types.js';

const BASIS_POINT_SCALE = 10_000n;

/** The ceiling in force for the commodity a line buys, for the R1 marking. */
function referenceOf(
  candidates: readonly IngredientCandidates[],
  ingredientCode: string,
): bigint | null {
  return (
    candidates.find((entry) => entry.requirement.ingredientCode === ingredientCode)?.requirement
      .referencePriceRupiah ?? null
  );
}

/**
 * Line ids, numbered within each supplier's own order.
 *
 * `PurchaseOrder.lines` is JSON, so the id has to be generated rather than
 * taken from a column, and it has to be stable within the order so a G2
 * exception can name one line and mean it (packages/shared/purchase-order.ts).
 * The commodity code is in the id as well, because a reader of the approval
 * card should not have to open the payload to know which line "line-03" is.
 */
function lineIdOf(index: number, ingredientCode: string): string {
  return `line-${String(index + 1).padStart(2, '0')}-${ingredientCode.toLowerCase()}`;
}

function toLine(request: {
  entry: DraftEntry;
  index: number;
  candidates: readonly IngredientCandidates[];
}): AllocationLine {
  const { entry, index } = request;
  const { offer } = entry;
  const reference = referenceOf(request.candidates, offer.ingredientCode);
  const tags = orderTags(entry.tags);

  return {
    lineId: lineIdOf(index, offer.ingredientCode),
    supplierId: offer.supplierId,
    supplierCode: offer.supplierCode,
    ingredientCode: offer.ingredientCode,
    unit: offer.unit,
    listingName: offer.listingName,
    channel: offer.channel,
    serviceDate: offer.serviceDate,
    qtyMilli: entry.qtyMilli,
    unitPriceRupiah: offer.unitPriceRupiah,
    amountRupiah: amountOf(offer, entry.qtyMilli),
    reason: describeLine(tags),
    tags,
    needsException: isWithinReference(offer, reference) ? null : 'R1',
  };
}

/** The plan as lines, numbered per supplier so each order numbers from one. */
function toLines(
  state: AllocationState,
  candidates: readonly IngredientCandidates[],
): AllocationLine[] {
  const indexBySupplier = new Map<string, number>();
  return state.all().map((entry) => {
    const index = indexBySupplier.get(entry.offer.supplierId) ?? 0;
    indexBySupplier.set(entry.offer.supplierId, index + 1);
    return toLine({ entry, index, candidates });
  });
}

function toMetrics(state: AllocationState, lineCount: number): AllocationMetrics {
  const totalAmountRupiah = state.grandTotalRupiah();
  const amounts = [...state.totalsBySupplier().values()];
  const largest = amounts.reduce((max, amount) => (amount > max ? amount : max), 0n);

  return {
    supplierCount: amounts.length,
    maxShareBasisPoints: shareInBasisPoints(largest, totalAmountRupiah),
    localShareBasisPoints: shareInBasisPoints(state.localTotalRupiah(), totalAmountRupiah),
    totalAmountRupiah,
    lineCount,
  };
}

/** What could not be bought, and why, per commodity. */
function toUnmet(
  state: AllocationState,
  candidates: readonly IngredientCandidates[],
): { unmet: AllocationUnmet[]; reasons: AllocationReason[] } {
  const unmet: AllocationUnmet[] = [];
  const reasons: AllocationReason[] = [];

  for (const entry of candidates) {
    const { ingredientCode, requiredMilli } = entry.requirement;
    const shortMilli = requiredMilli - state.quantityForIngredient(ingredientCode);
    if (shortMilli <= 0n) {
      continue;
    }

    unmet.push({ ingredientCode, qtyShortMilli: shortMilli });
    reasons.push(
      entry.offers.length === 0
        ? {
            code: 'NO_OFFER_FOR_INGREDIENT',
            message: `Tidak ada penawaran yang bisa dipakai untuk ${ingredientCode}.`,
            ingredientCode,
          }
        : {
            code: 'CAPACITY_SHORT',
            message: `Jumlah yang disanggupi pemasok untuk ${ingredientCode} belum menutup kebutuhan.`,
            ingredientCode,
          },
    );
  }

  return { unmet, reasons };
}

/** One reason per commodity that had to be bought over its ceiling (R1). */
function exceptionReasons(lines: readonly AllocationLine[]): AllocationReason[] {
  const codes = [
    ...new Set(
      lines.filter((line) => line.needsException === 'R1').map((line) => line.ingredientCode),
    ),
  ].sort();

  return codes.map((ingredientCode) => ({
    code: 'PRICE_ABOVE_REFERENCE_USED' as const,
    message: `${ingredientCode} terpaksa dibeli di atas harga acuan karena tidak ada kandidat lain; minta pengecualian G2 dengan alasan (R1).`,
    ingredientCode,
  }));
}

function decideStatus(request: {
  lines: readonly AllocationLine[];
  metrics: AllocationMetrics;
  unmetCount: number;
  params: AllocationParams;
  capBreached: boolean;
}): AllocationStatus {
  const { lines, metrics, params } = request;
  if (request.unmetCount > 0 || request.capBreached) {
    return 'INFEASIBLE';
  }
  if (lines.length === 0) {
    // Nothing had to be bought, so nothing is wrong — not even the supplier
    // floor, which is a rule about how spend is spread and not about spending.
    // A requirement already covered by stock is not a failed allocation (F1).
    return 'OK';
  }
  if (metrics.supplierCount < params.minSuppliers) {
    return 'INFEASIBLE';
  }
  return lines.some((line) => line.needsException !== null) ? 'OK_WITH_EXCEPTIONS' : 'OK';
}

function supplierCountReasons(
  metrics: AllocationMetrics,
  params: AllocationParams,
): AllocationReason[] {
  if (metrics.supplierCount >= params.minSuppliers) {
    return [];
  }
  return [
    {
      code: 'TOO_FEW_SUPPLIERS',
      message: `Alokasi baru memakai ${String(metrics.supplierCount)} pemasok, minimum ${String(params.minSuppliers)} (R2, tidak bisa dikecualikan).`,
    },
  ];
}

/**
 * Plans who supplies what.
 *
 * The repairs run in a fixed order and then the cap is re-checked, because
 * bringing a new supplier in for the count can itself push somebody over the
 * cap. Two rounds, not a loop to convergence: a third round has never changed
 * anything in practice, and an unbounded loop inside a tool call is a timeout
 * waiting to happen (NFR-2).
 */
export function allocate(input: AllocationInput, params: AllocationParams): AllocationResult {
  const screened = screenOffers(input.offers, params);
  const candidates = groupCandidates(input.requirements, screened.accepted);
  const state = new AllocationState();

  const capRupiah =
    (plannedTotalRupiah(candidates) * params.maxSupplierShareBasisPoints) / BASIS_POINT_SCALE;
  // Three passes, in this order and for the reason given in fill.ts: under the
  // cap, then over it, then — only for what is still missing — above the
  // ceiling.
  fillRequirements({ state, candidates, options: { capRupiah, withinReferenceOnly: true } });
  fillRequirements({
    state,
    candidates,
    options: { capRupiah: null, withinReferenceOnly: true },
  });
  fillRequirements({
    state,
    candidates,
    options: { capRupiah: null, withinReferenceOnly: false },
  });

  const repairReasons: AllocationReason[] = [];
  for (let round = 0; round < 2; round += 1) {
    repairReasons.push(...repairSupplierCount(state, candidates, params));
    repairReasons.push(...repairLocalShare(state, candidates, params));
    repairReasons.push(...repairShareCap(state, candidates, params));
  }

  const lines = toLines(state, candidates);
  const metrics = toMetrics(state, lines.length);
  const { unmet, reasons: unmetReasons } = toUnmet(state, candidates);
  const capBreached = [...state.totalsBySupplier().values()].some((amount) =>
    exceedsShareCap(amount, metrics.totalAmountRupiah, params.maxSupplierShareBasisPoints),
  );

  return {
    status: decideStatus({
      lines,
      metrics,
      unmetCount: unmet.length,
      params,
      capBreached,
    }),
    lines,
    metrics,
    unmet,
    reasons: dedupeReasons([
      ...screened.reasons,
      ...unmetReasons,
      ...supplierCountReasons(metrics, params),
      ...repairReasons,
      ...exceptionReasons(lines),
    ]),
  };
}

/**
 * One reason per distinct fact.
 *
 * Two repair rounds report the same unsolved breach twice, and a panel that
 * shows the same sentence twice reads as two problems.
 */
function dedupeReasons(reasons: readonly AllocationReason[]): AllocationReason[] {
  const seen = new Set<string>();
  const unique: AllocationReason[] = [];
  for (const reason of reasons) {
    const key = `${reason.code}|${reason.ingredientCode ?? ''}|${reason.supplierId ?? ''}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    unique.push(reason);
  }
  return unique;
}
