import { describe, expect, it } from 'vitest';

import { MarketplaceListingSchema, SearchListingsResultSchema } from './marketplace.js';

describe('marketplace contract', () => {
  it('should require three decimals on an available quantity', () => {
    const listing = {
      sku: 'SKU-SUP001-BERAS-PREMIUM',
      ingredientCode: 'BERAS-PREMIUM',
      name: 'Beras premium',
      unit: 'KG',
      unitPriceRupiah: '14500',
      quantityAvailable: '250',
      channel: 'PORTAL_WAJIB',
      supplierCode: 'SUP-001',
      supplierName: 'CV Tani Melati',
      isLocal: true,
    };

    expect(MarketplaceListingSchema.safeParse(listing).success).toBe(false);
    expect(
      MarketplaceListingSchema.safeParse({ ...listing, quantityAvailable: '250.000' }).success,
    ).toBe(true);
  });

  it('should say why a commodity has no listings', () => {
    const result = SearchListingsResultSchema.parse({
      ingredientCode: 'MINYAKITA',
      date: '2026-12-19',
      listingCount: 0,
      unavailableReason: 'PROHIBITED',
      listings: [],
    });

    expect(result.unavailableReason).toBe('PROHIBITED');
  });
});
