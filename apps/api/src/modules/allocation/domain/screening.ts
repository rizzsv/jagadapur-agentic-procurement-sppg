/**
 * Offers the rule engine would refuse, dropped before anything is planned
 * (T-31 decision 2a).
 *
 * Two rules have no way out, so a plan that contains them is not a plan: R4
 * prohibits the commodity outright and no approval can waive it, and R9 refuses
 * a mandated commodity bought outside the portal — the fix is to re-source the
 * line, not to ask a human. Everything else the solver may plan and let
 * `check_compliance` judge.
 *
 * The matching is `findMatchingLabel` from the compliance module itself, not a
 * copy of it. A second matcher would be a second opinion about what counts as
 * "Minyakita", and the day the two disagree is the day the solver plans a line
 * the rule engine rejects.
 *
 * Pure module.
 */

import { findMatchingLabel } from '../../rules/domain/compliance/index.js';

import type { AllocationOffer, AllocationParams, AllocationReason } from './types.js';

const MANDATED_CHANNEL = 'PORTAL_WAJIB';

export interface ScreeningResult {
  accepted: readonly AllocationOffer[];
  reasons: readonly AllocationReason[];
}

/** The labels R4 and R9 are matched against, the same two R4 itself uses. */
function labelsOf(offer: AllocationOffer): readonly (string | null)[] {
  return [offer.ingredientCode, offer.listingName];
}

function forbiddenReason(offer: AllocationOffer, label: string): AllocationReason {
  return {
    code: 'OFFER_REJECTED_FORBIDDEN_ITEM',
    message: `Penawaran ${offer.supplierCode} dibuang: cocok dengan barang terlarang "${label}" (R4, tanpa pengecualian).`,
    ingredientCode: offer.ingredientCode,
    supplierId: offer.supplierId,
    supplierCode: offer.supplierCode,
  };
}

function portalReason(offer: AllocationOffer, label: string): AllocationReason {
  return {
    code: 'OFFER_REJECTED_PORTAL_CHANNEL',
    message: `Penawaran ${offer.supplierCode} dibuang: "${label}" wajib lewat portal, kanalnya ${offer.channel} (R9).`,
    ingredientCode: offer.ingredientCode,
    supplierId: offer.supplierId,
    supplierCode: offer.supplierCode,
  };
}

function capacityReason(offer: AllocationOffer): AllocationReason {
  return {
    code: 'OFFER_WITHOUT_CAPACITY',
    message: `Penawaran ${offer.supplierCode} dibuang: tidak ada jumlah yang sanggup dikirim.`,
    ingredientCode: offer.ingredientCode,
    supplierId: offer.supplierId,
    supplierCode: offer.supplierCode,
  };
}

/** Why this offer cannot be planned, or null when it can. */
function reject(offer: AllocationOffer, params: AllocationParams): AllocationReason | null {
  const forbidden = findMatchingLabel(params.forbiddenItems, labelsOf(offer));
  if (forbidden !== null) {
    return forbiddenReason(offer, forbidden);
  }

  const mandated = findMatchingLabel(params.mandatoryPortalItems, labelsOf(offer));
  if (mandated !== null && offer.channel !== MANDATED_CHANNEL) {
    return portalReason(offer, mandated);
  }

  // A price of nothing is not a bargain, it is a missing figure; an offer with
  // no quantity is an offer of nothing. Neither belongs in a purchase order.
  if (offer.capacityMilli <= 0n || offer.unitPriceRupiah <= 0n) {
    return capacityReason(offer);
  }

  return null;
}

/**
 * Splits the offers into what may be planned and why the rest may not.
 *
 * Every drop is reported. A candidate that silently disappears is the hardest
 * kind of allocation to explain, and "why did it not use the cheapest chilli"
 * is the first question a reviewer asks.
 */
export function screenOffers(
  offers: readonly AllocationOffer[],
  params: AllocationParams,
): ScreeningResult {
  const accepted: AllocationOffer[] = [];
  const reasons: AllocationReason[] = [];

  for (const offer of offers) {
    const rejection = reject(offer, params);
    if (rejection === null) {
      accepted.push(offer);
      continue;
    }
    reasons.push(rejection);
  }

  // Sorted, because the loader hands the offers over in a query's order and a
  // plan whose explanation reorders itself between two runs over the same data
  // cannot be diffed — which is the whole of the determinism requirement
  // (NFR-3). The accepted offers need no sorting here: `groupCandidates` orders
  // them by the preference rules.
  return {
    accepted,
    reasons: reasons.sort(
      (left, right) =>
        (left.ingredientCode ?? '').localeCompare(right.ingredientCode ?? '') ||
        (left.supplierCode ?? '').localeCompare(right.supplierCode ?? '') ||
        left.code.localeCompare(right.code),
    ),
  };
}
