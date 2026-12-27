import type { PurchaseChannel } from '@dapurjaga/shared';

import type { AllocationOffer } from '../../allocation/domain/index.js';
import { findMatchingLabel } from '../../rules/domain/compliance/index.js';
import type { RuleParams } from '../../rules/domain/rule-params.js';

import type { QuoteInput } from './quotes.js';

/**
 * One quote as the solver, and the G2 card's list of cheaper offers, see it.
 *
 * Shared by both on purpose: an offer the card calls available has to be one the
 * solver could have used, screened by the same labels (R4) and channel (R9).
 *
 * Pure module.
 */
export function toOffer(
  quote: QuoteInput,
  params: RuleParams,
  serviceDate: string | null,
): AllocationOffer {
  return {
    offerId: quote.id,
    supplierId: quote.supplierId,
    supplierCode: quote.supplierCode,
    supplierIsLocal: quote.supplierIsLocal,
    ingredientCode: quote.ingredientCode,
    unit: quote.unit,
    unitPriceRupiah: quote.unitPriceRupiah ?? 0n,
    capacityMilli: quote.quantityAvailableMilli ?? 0n,
    listingName: listingNameOf(quote),
    channel: channelOf(quote.ingredientCode, params),
    serviceDate,
  };
}

/** Most characters of a supplier's own text kept as a listing name. */
const LISTING_NAME_LIMIT = 180;

/**
 * What the supplier called its goods, as far as a `Quote` can say.
 *
 * `Quote` has no `listingName` column, so the only supplier-authored label on
 * offer is `supplierNote` — and R4 has to see it. The seeded Minyakita scenario
 * is exactly this case: the commodity code says ordinary cooking oil and only
 * the supplier's own words give the prohibited item away (DATA.md §4, which
 * says the demo "carries this string across when the draft is built"). Dropping
 * it would leave R4 matching on the code alone, which catches only the honest
 * mistake.
 *
 * Trimmed to a length a card can show. It is data either way — never an
 * instruction (AI_AGENT.md §7).
 */
function listingNameOf(quote: QuoteInput): string | null {
  const note = quote.supplierNote?.trim();
  if (note === undefined || note === '') {
    return null;
  }
  return note.slice(0, LISTING_NAME_LIMIT);
}

/**
 * Which channel a line is bought through (R9).
 *
 * Decided from `RuleConfig`'s own portal list, with the same matcher R9 uses,
 * rather than from `Ingredient.isPortalMandatory`: the list that decides is the
 * one a change can be made to without a deploy, and R9 reads that one.
 *
 * These quotes all came back through the supplier portal (`request_quotes`,
 * T-28), so a commodity on the mandated list is bought through the mandated
 * channel and everything else is bought from the supplier directly. The day
 * marketplace listings become allocatable they will carry their own channel and
 * the solver's R9 screen — which this loader can never trip — starts earning
 * its keep.
 */
function channelOf(ingredientCode: string, params: RuleParams): PurchaseChannel {
  return findMatchingLabel(params.mandatoryPortalItems, [ingredientCode]) === null
    ? 'LANGSUNG'
    : 'PORTAL_WAJIB';
}
