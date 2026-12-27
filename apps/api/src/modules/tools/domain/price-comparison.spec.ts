import { describe, expect, it } from '@jest/globals';
import { G2PriceComparisonRecordSchema, type RuleResult } from '@dapurjaga/shared';

import { parseRuleParams } from '../../rules/domain/rule-params.js';
import { INITIAL_RULE_PARAMS } from '../../rules/domain/initial-rule-config.js';

import { comparePrices, type PriceComparisonInput } from './price-comparison.js';
import type { QuoteInput } from './quotes.js';

/**
 * The rice of the live smoke of 27 December: a local offer at Rp18.178 against a
 * HET of Rp14.900, with 89,634 kg of a Rp14.934 offer left over.
 */
const AS_OF = new Date('2027-01-04T03:00:00.000Z');
const PARAMS = parseRuleParams(INITIAL_RULE_PARAMS);

function quote(overrides: Partial<QuoteInput> = {}): QuoteInput {
  return {
    id: 'q-luar',
    status: 'RECEIVED',
    supplierId: 'sup-luar',
    supplierCode: 'SUP-LUAR',
    supplierName: 'Pemasok luar',
    supplierIsLocal: false,
    supplierIsActive: true,
    ingredientId: 'ing-beras',
    ingredientCode: 'BERAS-PREMIUM',
    unit: 'KG',
    unitPriceRupiah: 14_934n,
    quantityAvailableMilli: 583_859n,
    validUntil: new Date('2027-01-09T03:00:00.000Z'),
    supplierNote: null,
    ...overrides,
  };
}

function finding(overrides: Partial<RuleResult> = {}): RuleResult {
  return {
    rule: 'R1',
    outcome: 'BLOCK',
    exceptionAllowed: true,
    excepted: false,
    subject: {
      poDraftId: 'po-mahal',
      lineId: 'line-1',
      supplierId: 'sup-mahal',
      ingredientCode: 'BERAS-PREMIUM',
    },
    code: 'PRICE_ABOVE_HET',
    facts: {
      unitPriceRupiah: '18178',
      referencePriceRupiah: '14900',
      referencePriceKind: 'HET',
      excessRupiah: '3278',
    },
    ...overrides,
  };
}

function compare(
  quotes: readonly QuoteInput[],
  overrides: Partial<PriceComparisonInput> = {},
): ReturnType<typeof comparePrices> {
  return comparePrices({
    findings: [finding()],
    orders: [
      {
        id: 'po-mahal',
        supplierCode: 'SUP-MAHAL',
        supplierName: 'Pemasok mahal',
        supplierIsLocal: true,
        lines: [{ lineId: 'line-1', quantity: '562.970', unit: 'KG' }],
      },
    ],
    orderedLines: [
      { supplierId: 'sup-mahal', ingredientId: 'ing-beras', quantity: '562.970' },
      { supplierId: 'sup-luar', ingredientId: 'ing-beras', quantity: '494.225' },
    ],
    quotes,
    params: PARAMS,
    asOf: AS_OF,
    ...overrides,
  });
}

describe('comparePrices', () => {
  it('menghitung selisih rupiah, persen, dan total baris dari temuan', () => {
    const [record] = compare([]);

    expect(G2PriceComparisonRecordSchema.parse(record)).toEqual({
      poDraftId: 'po-mahal',
      lineId: 'line-1',
      comparison: {
        supplierCode: 'SUP-MAHAL',
        supplierName: 'Pemasok mahal',
        supplierIsLocal: true,
        quantity: '562.970',
        unit: 'KG',
        unitPriceRupiah: '18178',
        referencePriceRupiah: '14900',
        referencePriceKind: 'HET',
        excessRupiah: '3278',
        excessBasisPoints: '2200',
        excessTotalRupiah: '1845416',
        cheaperOffers: [],
      },
    });
  });

  it('menampilkan penawaran lebih murah dengan sisa jumlah, dan bilang kalau itu juga di atas HET', () => {
    const [record] = compare([quote()]);

    expect(record?.comparison.cheaperOffers).toEqual([
      {
        supplierCode: 'SUP-LUAR',
        supplierName: 'Pemasok luar',
        supplierIsLocal: false,
        unitPriceRupiah: '14934',
        remainingQuantity: '89.634',
        savingPerUnitRupiah: '3244',
        aboveReference: true,
        excessRupiah: '34',
        excessBasisPoints: '23',
      },
    ]);
  });

  it.each<[string, Partial<QuoteInput>]>([
    ['kena R4 dari nama barangnya', { supplierNote: 'MinyaKita kemasan pemerintah' }],
    ['kedaluwarsa', { validUntil: new Date('2027-01-04T02:59:59.000Z') }],
    ['stoknya habis dipakai draf', { quantityAvailableMilli: 494_225n }],
    ['tanpa jumlah', { quantityAvailableMilli: null }],
    ['ditolak pemasok', { status: 'REJECTED' }],
    ['belum dijawab', { status: 'REQUESTED', unitPriceRupiah: null }],
    ['pemasoknya tidak aktif', { supplierIsActive: false }],
    ['tidak lebih murah', { unitPriceRupiah: 18_178n }],
    ['satuannya lain', { unit: 'LITER' }],
    ['bahannya lain', { ingredientCode: 'BERAS-MEDIUM' }],
  ])('tidak menawarkan penawaran yang %s', (_why, overrides) => {
    expect(compare([quote(overrides)])[0]?.comparison.cheaperOffers).toEqual([]);
  });

  it('mengurutkan dari yang termurah dan menandai yang tidak di atas HET', () => {
    const offers = compare([
      quote(),
      quote({ id: 'q-2', supplierId: 's2', supplierCode: 'SUP-B', unitPriceRupiah: 14_900n }),
      quote({ id: 'q-3', supplierId: 's3', supplierCode: 'SUP-A', unitPriceRupiah: 14_900n }),
    ])[0]?.comparison.cheaperOffers;

    expect(offers?.map((offer) => offer.supplierCode)).toEqual(['SUP-A', 'SUP-B', 'SUP-LUAR']);
    expect(offers?.[0]).toMatchObject({
      aboveReference: false,
      excessRupiah: '0',
      excessBasisPoints: '0',
    });
  });

  it.each<[string, Partial<RuleResult>]>([
    ['aturan lain', { rule: 'R5' }],
    ['yang hanya peringatan', { outcome: 'WARN' }],
    ['yang sudah dikecualikan', { excepted: true }],
  ])('tidak membandingkan temuan %s', (_why, overrides) => {
    expect(compare([quote()], { findings: [finding(overrides)] })).toEqual([]);
  });
});
