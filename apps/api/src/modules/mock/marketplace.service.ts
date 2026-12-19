import { Injectable } from '@nestjs/common';

import {
  SearchListingsRequestSchema,
  SearchListingsResultSchema,
  serializeQuantity,
  serializeRupiah,
  type MarketplaceListing,
  type SearchListingsRequest,
  type SearchListingsResult,
} from '@dapurjaga/shared';

import { deriveQuantityMilli } from './domain/pricing.js';
import { anchorSupplierCode, sellsIngredient } from './domain/offerings.js';
import type { MarketplacePort } from './domain/ports.js';
import { findScenario } from './fixtures/scenarios.js';
import { MockPriceService } from './mock-price.service.js';
import { MockRepository, type MockIngredientRow, type MockSupplierRow } from './mock.repository.js';

/**
 * The mock marketplace (ARCHITECTURE.md §1).
 *
 * Listings are derived from whatever suppliers and commodities the database
 * holds, so the market follows the seed rather than duplicating it. Two rules
 * are enforced here rather than left to a check downstream:
 *
 *  - a commodity flagged `isProhibited` (R4) is never listed. Minyakita has no
 *    price in this market because nobody may sell it, which is a different
 *    answer from "out of stock" and the result says which.
 *  - a commodity flagged `isPortalMandatory` (R9) is listed as
 *    `channel: 'PORTAL_WAJIB'`, so a caller can see the restriction without
 *    looking the commodity up again.
 *
 * Both the request and the answer go through Zod, even in process: the point of
 * a mock is that the contract it honours is the contract a real marketplace
 * would have to honour (BACKEND.md §2.3).
 */
@Injectable()
export class MockMarketplaceService implements MarketplacePort {
  public constructor(
    private readonly repository: MockRepository,
    private readonly prices: MockPriceService,
  ) {}

  public async searchListings(request: SearchListingsRequest): Promise<SearchListingsResult> {
    const { ingredientCode, date } = SearchListingsRequestSchema.parse(request);

    const ingredient = await this.repository.findIngredientByCode(ingredientCode);
    if (ingredient === null) {
      return emptyResult(ingredientCode, date, 'NOT_IN_CATALOG');
    }
    if (ingredient.isProhibited) {
      return emptyResult(ingredientCode, date, 'PROHIBITED');
    }

    const carriers = await this.findCarriers(ingredientCode);
    if (carriers.length === 0) {
      return emptyResult(ingredientCode, date, 'NO_SUPPLIER');
    }

    const at = new Date(`${date}T00:00:00.000Z`);
    const listings = await Promise.all(
      carriers.map((supplier) => this.toListing({ supplier, ingredient, date, at })),
    );
    listings.sort((left, right) => comparePrice(left, right));

    return SearchListingsResultSchema.parse({
      ingredientCode,
      date,
      listingCount: listings.length,
      unavailableReason: null,
      listings,
    });
  }

  /** The active suppliers that carry a commodity, anchor included. */
  private async findCarriers(ingredientCode: string): Promise<MockSupplierRow[]> {
    const suppliers = await this.repository.findActiveSuppliers();
    const anchor = anchorSupplierCode(
      ingredientCode,
      suppliers.map((supplier) => supplier.code),
    );

    return suppliers.filter((supplier) =>
      sellsIngredient({
        supplierCode: supplier.code,
        ingredientCode,
        anchorSupplierCode: anchor,
        carriesWholeCatalogue: findScenario(supplier.code) !== undefined,
      }),
    );
  }

  private async toListing(request: {
    supplier: MockSupplierRow;
    ingredient: MockIngredientRow;
    date: string;
    at: Date;
  }): Promise<MarketplaceListing> {
    const { supplier, ingredient } = request;
    const unitPriceRupiah = await this.prices.unitPriceRupiah({
      supplier,
      ingredient,
      serviceDate: request.date,
      at: request.at,
    });

    return {
      sku: `SKU-${supplier.code}-${ingredient.code}`,
      ingredientCode: ingredient.code,
      name: ingredient.name,
      unit: ingredient.unit,
      unitPriceRupiah: serializeRupiah(unitPriceRupiah),
      quantityAvailable: serializeQuantity(
        deriveQuantityMilli([supplier.code, ingredient.code, request.date], ingredient.unit),
      ),
      channel: ingredient.isPortalMandatory ? 'PORTAL_WAJIB' : 'LOKAPASAR',
      supplierCode: supplier.code,
      supplierName: supplier.name,
      isLocal: supplier.isLocal,
    };
  }
}

/**
 * Cheapest first, then by SKU. Prices are strings of whole rupiah, so they are
 * compared as bigint rather than lexically: "9000" sorts after "14500" as text.
 */
function comparePrice(left: MarketplaceListing, right: MarketplaceListing): number {
  const difference = BigInt(left.unitPriceRupiah) - BigInt(right.unitPriceRupiah);
  if (difference !== 0n) {
    return difference < 0n ? -1 : 1;
  }
  return left.sku.localeCompare(right.sku);
}

function emptyResult(
  ingredientCode: string,
  date: string,
  unavailableReason: 'PROHIBITED' | 'NOT_IN_CATALOG' | 'NO_SUPPLIER',
): SearchListingsResult {
  return SearchListingsResultSchema.parse({
    ingredientCode,
    date,
    listingCount: 0,
    unavailableReason,
    listings: [],
  });
}
