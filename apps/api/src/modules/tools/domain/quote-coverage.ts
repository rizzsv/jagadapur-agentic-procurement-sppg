/**
 * Which commodities have not been put to any supplier yet (KAN-28 decision 1).
 *
 * The live run of 22 December asked for quotes on twenty commodities,
 * allocated, and only then asked about the rest. The allocation it wrote was
 * missing every commodity nobody had asked about, and the rule check that
 * followed judged a plan that was never going to be complete. A sentence in the
 * prompt did not prevent that; a refusal does.
 *
 * "Covered" means the question has been asked, not that the answer was good:
 *
 *  - an offer that may still be acted on covers its commodity;
 *  - so does a refusal, or a supplier that has not answered. There is nothing
 *    further to ask for within one day, and refusing again would trap the run
 *    in a loop no tool call can leave. The solver reports such a commodity as
 *    having no valid offer instead.
 *  - a price whose validity has run out does **not**: that is a question worth
 *    asking again.
 *
 * Pure module.
 */

import { REQUEST_QUOTES_INGREDIENT_LIMIT } from '@dapurjaga/shared';

import { ToolError } from './errors.js';
import { isActionableQuote, type QuoteInput } from './quotes.js';

/** The commodities, in order, that no usable question has been asked about. */
export function findUncoveredIngredients(
  neededCodes: readonly string[],
  quotes: readonly QuoteInput[],
  asOf: Date,
): string[] {
  const covered = new Set(
    quotes
      .filter((quote) => quote.status !== 'RECEIVED' || isActionableQuote(quote, asOf))
      .filter((quote) => quote.status !== 'EXPIRED')
      .map((quote) => quote.ingredientCode),
  );
  return [...new Set(neededCodes)].filter((code) => !covered.has(code)).sort();
}

/**
 * The refusal, naming what is missing and what to do about it.
 *
 * At most as many codes as one `request_quotes` accepts, so the list can be
 * copied into the next call as it stands.
 *
 * The days are named because the refusal is an instruction as much as an error:
 * without them the live run of 26 December took "26 commodities" as a reason to
 * plan the whole period (KAN-24).
 */
export function quotesIncompleteError(
  missing: readonly string[],
  serviceDates: readonly string[] | undefined,
): ToolError {
  const listed = missing.slice(0, REQUEST_QUOTES_INGREDIENT_LIMIT);
  const rest = missing.length - listed.length;
  const more = rest > 0 ? ` Masih ada ${String(rest)} bahan lain sesudah ini.` : '';
  const scope =
    serviceDates === undefined
      ? 'seluruh periode berjalan'
      : `tanggal layanan ${serviceDates.join(', ')}`;
  const only =
    serviceDates === undefined
      ? ''
      : ' Yang ditanyakan hanya bahan untuk tanggal itu; jangan menambah tanggal lain.';
  return new ToolError(
    'QUOTES_INCOMPLETE',
    `${String(missing.length)} bahan untuk ${scope} belum punya penawaran: ${listed.join(', ')}.${more}${only} Panggil request_quotes untuk kode itu (maksimal ${String(REQUEST_QUOTES_INGREDIENT_LIMIT)} per panggilan), lalu collect_quotes, baru allocate_suppliers lagi. Draf PO tidak diubah.`,
  );
}
