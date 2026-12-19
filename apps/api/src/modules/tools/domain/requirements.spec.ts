import { describe, expect, it } from '@jest/globals';

import { ToolError } from './errors.js';
import {
  computeRequirements,
  type RequirementIngredient,
  type RequirementMenuDay,
} from './requirements.js';

/**
 * F1 in one function: grammage x portions, plus shrinkage, minus stock, never
 * negative, and never a float. Every number below is checked as an exact
 * 3-decimal string, because "about 225 kg" is not an order.
 */

const RICE: RequirementIngredient = {
  id: 'ing-beras',
  code: 'BERAS-PREMIUM',
  name: 'Beras premium',
  unit: 'KG',
  shrinkageBasisPoints: 0,
};

const EGG: RequirementIngredient = {
  id: 'ing-telur',
  code: 'TELUR-AYAM',
  name: 'Telur ayam',
  unit: 'BUTIR',
  shrinkageBasisPoints: 0,
};

const OIL: RequirementIngredient = {
  id: 'ing-minyak',
  code: 'MINYAK-GORENG',
  name: 'Minyak goreng',
  unit: 'LITER',
  shrinkageBasisPoints: 0,
};

function day(portions: number, items: unknown, date = '2026-12-01'): RequirementMenuDay {
  return { serviceDate: new Date(`${date}T00:00:00.000Z`), portions, items };
}

describe('computeRequirements', () => {
  it('should multiply grammage by portions and convert grams to kilograms', () => {
    const lines = computeRequirements(
      [day(3000, [{ ingredientId: RICE.id, gramsPerPortion: '75' }])],
      [RICE],
      [],
    );

    expect(lines).toHaveLength(1);
    // 75 g x 3000 = 225.000 kg
    expect(lines[0]?.grossRequirement).toBe('225.000');
    expect(lines[0]?.unit).toBe('KG');
    expect(lines[0]?.ingredientCode).toBe('BERAS-PREMIUM');
  });

  it('should add shrinkage in basis points', () => {
    const withShrinkage: RequirementIngredient = { ...RICE, shrinkageBasisPoints: 250 };

    const lines = computeRequirements(
      [day(3000, [{ ingredientId: RICE.id, gramsPerPortion: '75' }])],
      [withShrinkage],
      [],
    );

    // 225.000 kg + 2.5% = 230.625 kg
    expect(lines[0]?.grossRequirement).toBe('230.625');
  });

  it('should sum the same commodity across days and dishes', () => {
    const lines = computeRequirements(
      [
        day(1000, [
          { ingredientId: RICE.id, gramsPerPortion: '75', dish: 'nasi' },
          { ingredientId: RICE.id, gramsPerPortion: '5', dish: 'bubur' },
        ]),
        day(500, [{ ingredientId: RICE.id, gramsPerPortion: '75' }], '2026-12-02'),
      ],
      [RICE],
      [],
    );

    // (80 g x 1000) + (75 g x 500) = 80.000 + 37.500 = 117.500 kg
    expect(lines[0]?.grossRequirement).toBe('117.500');
  });

  it('should subtract the stock on hand and report the shortfall', () => {
    const lines = computeRequirements(
      [day(3000, [{ ingredientId: RICE.id, gramsPerPortion: '75' }])],
      [RICE],
      [{ ingredientId: RICE.id, quantityMilli: 25_000n }],
    );

    expect(lines[0]?.stock).toBe('25.000');
    expect(lines[0]?.shortfall).toBe('200.000');
  });

  it('should never report a negative shortfall when stock covers the need', () => {
    const lines = computeRequirements(
      [day(100, [{ ingredientId: RICE.id, gramsPerPortion: '75' }])],
      [RICE],
      [{ ingredientId: RICE.id, quantityMilli: 500_000n }],
    );

    expect(lines[0]?.grossRequirement).toBe('7.500');
    expect(lines[0]?.shortfall).toBe('0.000');
  });

  it('should round to three decimals without floating point drift', () => {
    // 0.1 g x 3 portions = 0.3 g = 0.0003 kg, which rounds to nothing;
    // 2 g x 3 = 6 g = 0.006 kg stays exact. A float sum of 0.1 would not.
    const lines = computeRequirements(
      [
        day(3, [
          { ingredientId: RICE.id, gramsPerPortion: '0.1' },
          { ingredientId: RICE.id, gramsPerPortion: '2' },
        ]),
      ],
      [RICE],
      [],
    );

    expect(lines[0]?.grossRequirement).toBe('0.006');
  });

  it('should take unitsPerPortion for a commodity counted in BUTIR', () => {
    const lines = computeRequirements(
      [day(250, [{ ingredientId: EGG.id, unitsPerPortion: '1' }])],
      [EGG],
      [],
    );

    expect(lines[0]?.unit).toBe('BUTIR');
    expect(lines[0]?.grossRequirement).toBe('250.000');
  });

  it('should take unitsPerPortion for a commodity counted in LITER', () => {
    const lines = computeRequirements(
      [day(3000, [{ ingredientId: OIL.id, unitsPerPortion: '0.01' }])],
      [OIL],
      [],
    );

    expect(lines[0]?.grossRequirement).toBe('30.000');
  });

  it('should refuse a grammage on a non-KG commodity rather than guess a density', () => {
    expect(() =>
      computeRequirements([day(3000, [{ ingredientId: OIL.id, gramsPerPortion: '9' }])], [OIL], []),
    ).toThrow(ToolError);

    try {
      computeRequirements([day(3000, [{ ingredientId: OIL.id, gramsPerPortion: '9' }])], [OIL], []);
      throw new Error('computeRequirements menebak konversi gram ke liter');
    } catch (error) {
      expect((error as ToolError).code).toBe('MENU_ITEM_CONVERSION_MISSING');
      expect((error as ToolError).message).toMatch(/unitsPerPortion/);
    }
  });

  it('should reject a unit it cannot compute in', () => {
    const odd = { ...RICE, unit: 'TON' } as unknown as RequirementIngredient;

    try {
      computeRequirements([day(1, [{ ingredientId: RICE.id, gramsPerPortion: '75' }])], [odd], []);
      throw new Error('computeRequirements menerima satuan tak dikenal');
    } catch (error) {
      expect((error as ToolError).code).toBe('MENU_ITEM_UNIT_UNSUPPORTED');
    }
  });

  it('should reject a menu item with neither grammage nor unit amount', () => {
    try {
      computeRequirements([day(1, [{ ingredientId: RICE.id, dish: 'nasi' }])], [RICE], []);
      throw new Error('computeRequirements menerima item menu tanpa takaran');
    } catch (error) {
      expect((error as ToolError).code).toBe('MENU_ITEM_INVALID');
    }
  });

  it('should reject a quantity sent as a JSON number', () => {
    try {
      computeRequirements([day(1, [{ ingredientId: RICE.id, gramsPerPortion: 75 }])], [RICE], []);
      throw new Error('computeRequirements menerima jumlah sebagai angka JSON');
    } catch (error) {
      expect((error as ToolError).code).toBe('MENU_ITEM_INVALID');
    }
  });

  it('should reject a commodity the catalog does not have', () => {
    try {
      computeRequirements([day(1, [{ ingredientId: 'ing-hantu', gramsPerPortion: '1' }])], [], []);
      throw new Error('computeRequirements menerima bahan tak dikenal');
    } catch (error) {
      expect((error as ToolError).code).toBe('INGREDIENT_NOT_FOUND');
    }
  });

  it('should reject negative portions', () => {
    try {
      computeRequirements([day(-1, [{ ingredientId: RICE.id, gramsPerPortion: '1' }])], [RICE], []);
      throw new Error('computeRequirements menerima porsi negatif');
    } catch (error) {
      expect((error as ToolError).code).toBe('MENU_ITEM_INVALID');
    }
  });

  it('should contribute nothing for a day with no portions', () => {
    const lines = computeRequirements(
      [day(0, [{ ingredientId: RICE.id, gramsPerPortion: '75' }])],
      [RICE],
      [],
    );

    expect(lines[0]?.grossRequirement).toBe('0.000');
    expect(lines[0]?.shortfall).toBe('0.000');
  });

  it('should return nothing for an empty menu', () => {
    expect(computeRequirements([], [RICE], [])).toStrictEqual([]);
  });

  it('should order lines by commodity code so two runs read alike', () => {
    const lines = computeRequirements(
      [
        day(100, [
          { ingredientId: OIL.id, unitsPerPortion: '0.01' },
          { ingredientId: EGG.id, unitsPerPortion: '1' },
          { ingredientId: RICE.id, gramsPerPortion: '75' },
        ]),
      ],
      [RICE, EGG, OIL],
      [],
    );

    expect(lines.map((line) => line.ingredientCode)).toStrictEqual([
      'BERAS-PREMIUM',
      'MINYAK-GORENG',
      'TELUR-AYAM',
    ]);
  });
});
