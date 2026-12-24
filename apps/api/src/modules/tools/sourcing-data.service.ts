import { Inject, Injectable } from '@nestjs/common';

import { MARKETPLACE_PORT, type MarketplacePort } from '../mock/domain/ports.js';
import { SUPPLIER_PORTAL_PORT, type SupplierPortalPort } from '../mock/domain/ports.js';

/**
 * The market data two read tools need (T-28).
 *
 * It exists so `ReadToolsService` keeps three collaborators rather than five.
 * It also puts the two questions the read tools ask the mocks in one place:
 * "what is this commodity going for" and "does this supplier sell it".
 *
 * Read only. Nothing here writes, and neither does either caller.
 */
@Injectable()
export class SourcingDataService {
  public constructor(
    @Inject(MARKETPLACE_PORT) private readonly marketplace: MarketplacePort,
    @Inject(SUPPLIER_PORTAL_PORT) private readonly portal: SupplierPortalPort,
  ) {}

  /**
   * The cheapest marketplace price per commodity, as a rupiah string, or null
   * where nothing is on sale.
   *
   * Null is a real answer and the caller must say so rather than omit the
   * field: a prohibited commodity has no price because nobody may sell it
   * (R4), and a missing key would read as "not looked up".
   */
  public async cheapestPriceByCode(
    codes: readonly string[],
    date: string,
  ): Promise<Map<string, string | null>> {
    const results = await Promise.all(
      codes.map(async (ingredientCode) => {
        const listings = await this.marketplace.searchListings({ ingredientCode, date });
        return [ingredientCode, listings.listings[0]?.unitPriceRupiah ?? null] as const;
      }),
    );
    return new Map(results);
  }

  /**
   * Which of these suppliers sell a commodity, according to the portal.
   *
   * This is what closes assumption #3 of T-27. Before, `list_suppliers` could
   * only filter on suppliers that had already quoted for a commodity, so a
   * supplier nobody had asked yet was invisible to the very tool whose job is
   * to find suppliers worth asking.
   */
  public async suppliersSelling(
    supplierIds: readonly string[],
    ingredientCode: string,
  ): Promise<Set<string>> {
    const sellers = await this.sellersByIngredient(supplierIds, [ingredientCode]);
    return sellers.get(ingredientCode) ?? new Set();
  }

  /** The same question for many commodities, in one read of the portal. */
  public async sellersByIngredient(
    supplierIds: readonly string[],
    ingredientCodes: readonly string[],
  ): Promise<Map<string, Set<string>>> {
    const sellers = await this.portal.findSellers({ supplierIds, ingredientCodes });
    return new Map([...sellers].map(([code, ids]) => [code, new Set(ids)]));
  }
}
