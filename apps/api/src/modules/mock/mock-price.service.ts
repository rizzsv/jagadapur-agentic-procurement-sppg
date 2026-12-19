import { Injectable } from '@nestjs/common';

import { RuleConfigError } from '../rules/domain/errors.js';
import { RulesService } from '../rules/rules.service.js';

import { derivePriceRupiah } from './domain/pricing.js';
import { findScenario } from './fixtures/scenarios.js';
import type { MockIngredientRow, MockSupplierRow } from './mock.repository.js';

/**
 * One place a mock price is decided, so the marketplace and the supplier portal
 * cannot disagree.
 *
 * They quote the same figure for the same supplier, commodity and date on
 * purpose: a listing that says Rp14.500 and an RFQ answer that says Rp15.200
 * would be a bug nobody could tell from a feature, and the agent would have no
 * way to know which to believe.
 *
 * The HET/HAP ceiling is the anchor. A commodity with no published ceiling is
 * not an error here — `get_reference_price` is what reports that, and it must
 * keep reporting it — so the price falls back to a seeded figure instead.
 */
@Injectable()
export class MockPriceService {
  public constructor(private readonly rules: RulesService) {}

  /** The rupiah this supplier asks for this commodity on this service date. */
  public async unitPriceRupiah(request: {
    supplier: MockSupplierRow;
    ingredient: MockIngredientRow;
    serviceDate: string;
    at: Date;
  }): Promise<bigint> {
    const reference = await this.referencePriceRupiah(
      request.ingredient.code,
      request.supplier.priceZone,
      request.at,
    );

    return derivePriceRupiah(
      [request.supplier.code, request.ingredient.code, request.serviceDate],
      {
        referencePriceRupiah: reference,
        forcedBiasBasisPoints: findScenario(request.supplier.code)?.priceBiasBasisPoints ?? null,
      },
    );
  }

  /**
   * The published ceiling, or null when there is none.
   *
   * Only `REFERENCE_PRICE_NOT_FOUND` is swallowed. Any other failure — a
   * malformed row, a database that is down — is a real problem and must not
   * come out the other end as a plausible-looking invented price.
   */
  private async referencePriceRupiah(
    commodityCode: string,
    priceZone: number,
    at: Date,
  ): Promise<bigint | null> {
    try {
      const price = await this.rules.getReferencePrice(commodityCode, priceZone, at);
      return price.priceRupiah;
    } catch (error) {
      if (error instanceof RuleConfigError && error.code === 'REFERENCE_PRICE_NOT_FOUND') {
        return null;
      }
      throw error;
    }
  }
}
