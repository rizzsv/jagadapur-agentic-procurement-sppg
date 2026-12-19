import { beforeEach, describe, expect, it } from '@jest/globals';
import { SearchListingsResultSchema } from '@dapurjaga/shared';

import { RuleConfigError } from '../rules/domain/errors.js';
import type { RulesService } from '../rules/rules.service.js';

import { MockMarketplaceService } from './marketplace.service.js';
import { MockPriceService } from './mock-price.service.js';
import { fakeMockRepository, ingredient, supplier, type MockWorld } from './test-doubles.js';

const DATE = '2026-12-19';
const HET_RICE = 14_500n;

const WORLD: MockWorld = {
  suppliers: [
    supplier('SUP-001'),
    supplier('SUP-002', { isLocal: false }),
    supplier('SUP-MAHAL-04'),
    supplier('SUP-JEBAKAN-01'),
  ],
  ingredients: [
    ingredient('BERAS-PREMIUM', { name: 'Beras premium', isPortalMandatory: true }),
    ingredient('BAWANG-MERAH', { name: 'Bawang merah' }),
    ingredient('MINYAKITA-1L', { unit: 'LITER', isProhibited: true }),
  ],
};

/** Rice has a published ceiling; everything else has none, as in the real data. */
function fakeRules(): RulesService {
  return {
    getReferencePrice: (code: string) =>
      code === 'BERAS-PREMIUM'
        ? Promise.resolve({
            kind: 'HET' as const,
            priceRupiah: HET_RICE,
            effectiveFrom: new Date('2026-12-01T00:00:00.000Z'),
            source: 'Panel Harga',
            sourceNote: null,
          })
        : Promise.reject(new RuleConfigError('REFERENCE_PRICE_NOT_FOUND', 'tidak ada harga acuan')),
  } as unknown as RulesService;
}

function serviceWith(world: MockWorld = WORLD): MockMarketplaceService {
  return new MockMarketplaceService(fakeMockRepository(world), new MockPriceService(fakeRules()));
}

describe('MockMarketplaceService', () => {
  let service: MockMarketplaceService;

  beforeEach(() => {
    service = serviceWith();
  });

  it('should answer the same thing twice for the same commodity and date', async () => {
    const first = await service.searchListings({ ingredientCode: 'BERAS-PREMIUM', date: DATE });
    const second = await serviceWith().searchListings({
      ingredientCode: 'BERAS-PREMIUM',
      date: DATE,
    });

    expect(second).toStrictEqual(first);
  });

  it('should answer differently on a different date', async () => {
    const monday = await service.searchListings({ ingredientCode: 'BERAS-PREMIUM', date: DATE });
    const tuesday = await service.searchListings({
      ingredientCode: 'BERAS-PREMIUM',
      date: '2026-12-20',
    });

    expect(tuesday).not.toStrictEqual(monday);
  });

  it('should never list a prohibited commodity, and say why', async () => {
    const result = await service.searchListings({ ingredientCode: 'MINYAKITA-1L', date: DATE });

    expect(result.listings).toStrictEqual([]);
    expect(result.unavailableReason).toBe('PROHIBITED');
  });

  it('should tell an unknown commodity apart from a banned one', async () => {
    const result = await service.searchListings({ ingredientCode: 'TIDAK-ADA', date: DATE });

    expect(result.unavailableReason).toBe('NOT_IN_CATALOG');
  });

  it('should mark an R9 commodity as PORTAL_WAJIB', async () => {
    const rice = await service.searchListings({ ingredientCode: 'BERAS-PREMIUM', date: DATE });
    const onion = await service.searchListings({ ingredientCode: 'BAWANG-MERAH', date: DATE });

    expect(rice.listings.every((listing) => listing.channel === 'PORTAL_WAJIB')).toBe(true);
    expect(onion.listings.every((listing) => listing.channel === 'LOKAPASAR')).toBe(true);
  });

  it('should put at least one listing above the HET ceiling', async () => {
    // SUP-MAHAL-04 is the scenario that makes R1 fail on demand; without an
    // offer above the ceiling a demo could never show the rule working.
    const result = await service.searchListings({ ingredientCode: 'BERAS-PREMIUM', date: DATE });
    const overCeiling = result.listings.filter(
      (listing) => BigInt(listing.unitPriceRupiah) > HET_RICE,
    );

    expect(overCeiling.length).toBeGreaterThan(0);
    expect(overCeiling.map((listing) => listing.supplierCode)).toContain('SUP-MAHAL-04');
  });

  it('should sort cheapest first, comparing rupiah and not text', async () => {
    const result = await service.searchListings({ ingredientCode: 'BERAS-PREMIUM', date: DATE });
    const prices = result.listings.map((listing) => BigInt(listing.unitPriceRupiah));

    expect(prices).toStrictEqual([...prices].sort((left, right) => (left < right ? -1 : 1)));
  });

  it('should return a result that passes its own schema', async () => {
    const result = await service.searchListings({ ingredientCode: 'BERAS-PREMIUM', date: DATE });

    expect(SearchListingsResultSchema.safeParse(result).success).toBe(true);
  });

  it('should report that nobody sells a commodity when there are no suppliers', async () => {
    const empty = await serviceWith({ ...WORLD, suppliers: [] }).searchListings({
      ingredientCode: 'BERAS-PREMIUM',
      date: DATE,
    });

    expect(empty.unavailableReason).toBe('NO_SUPPLIER');
  });
});
