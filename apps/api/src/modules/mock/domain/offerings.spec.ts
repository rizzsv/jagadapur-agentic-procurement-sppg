import { describe, expect, it } from '@jest/globals';

import { anchorSupplierCode, sellsIngredient } from './offerings.js';

const SUPPLIERS = Array.from(
  { length: 20 },
  (_unused, index) => `SUP-${String(index).padStart(3, '0')}`,
);

describe('anchorSupplierCode', () => {
  it('should pick a supplier from the list, stably', () => {
    const anchor = anchorSupplierCode('BERAS-PREMIUM', SUPPLIERS);

    expect(SUPPLIERS).toContain(anchor);
    expect(anchorSupplierCode('BERAS-PREMIUM', SUPPLIERS)).toBe(anchor);
  });

  it('should not depend on the order the suppliers arrived in', () => {
    expect(anchorSupplierCode('BERAS-PREMIUM', [...SUPPLIERS].reverse())).toBe(
      anchorSupplierCode('BERAS-PREMIUM', SUPPLIERS),
    );
  });

  it('should return null when there are no suppliers', () => {
    expect(anchorSupplierCode('BERAS-PREMIUM', [])).toBeNull();
  });
});

describe('sellsIngredient', () => {
  it('should always let the anchor carry the commodity', () => {
    const anchor = anchorSupplierCode('CABAI-MERAH', SUPPLIERS);

    expect(
      sellsIngredient({
        supplierCode: anchor ?? '',
        ingredientCode: 'CABAI-MERAH',
        anchorSupplierCode: anchor,
        carriesWholeCatalogue: false,
      }),
    ).toBe(true);
  });

  it('should leave every commodity with at least one supplier', () => {
    const codes = Array.from({ length: 40 }, (_unused, index) => `BAHAN-${String(index)}`);

    for (const ingredientCode of codes) {
      const anchor = anchorSupplierCode(ingredientCode, SUPPLIERS);
      const carriers = SUPPLIERS.filter((supplierCode) =>
        sellsIngredient({
          supplierCode,
          ingredientCode,
          anchorSupplierCode: anchor,
          carriesWholeCatalogue: false,
        }),
      );

      expect(carriers.length).toBeGreaterThan(0);
    }
  });

  it('should give the same answer twice', () => {
    const question = {
      supplierCode: 'SUP-003',
      ingredientCode: 'BERAS-PREMIUM',
      anchorSupplierCode: 'SUP-009',
      carriesWholeCatalogue: false,
    };

    expect(sellsIngredient(question)).toBe(sellsIngredient(question));
  });

  it('should let a scenario supplier carry anything', () => {
    expect(
      sellsIngredient({
        supplierCode: 'SUP-JEBAKAN-01',
        ingredientCode: 'BAHAN-YANG-TIDAK-DIBAWA',
        anchorSupplierCode: 'SUP-009',
        carriesWholeCatalogue: true,
      }),
    ).toBe(true);
  });
});
