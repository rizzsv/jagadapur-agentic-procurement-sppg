/**
 * Public price ceilings for zone 1 (Jawa) — HET for rice, HAP for the rest.
 *
 * Sources, as DATA.md §5 requires them to be citable:
 *  - Kepbadan 299/2025 — HET beras menurut zona (beras medium dan premium).
 *  - Perbadan 6/2024    — HAP jagung, telur ayam ras, dan daging ayam ras.
 *  - Perbadan 12/2024   — HAP bawang merah, bawang putih, cabai, gula
 *                         konsumsi, dan daging sapi.
 *
 * Where a HAP is published as a range, the **upper bound** is taken: R1 asks
 * whether a price is above the ceiling, and the lower bound is not the ceiling.
 *
 * `effectiveFrom` is 1 December 2026, before every service date in the data
 * set. That is deliberate. `get_reference_price` takes the newest row whose
 * `effectiveFrom` has passed on the service date asked about, so a row dated
 * later than the menu would make R1 report `NO_REFERENCE_PRICE` for a commodity
 * that does have a ceiling — a silent WARN instead of the BLOCK the demo is
 * meant to show.
 *
 * **Commodities deliberately left without a ceiling**: fish, tempe, tofu,
 * vegetables, fruit, milk, and cooking oil. The Dossier publishes no HET or HAP
 * for them, and inventing one would mean R1 judging a price against a number
 * nobody set. `check_compliance` therefore answers `WARN NO_REFERENCE_PRICE`
 * for those lines, which is the honest answer and not a gap in the seed.
 */

import type { PrismaClient, ReferencePriceKind } from '../../src/generated/prisma/client.js';

import { SPPG_PRICE_ZONE } from './sppg-users.js';

/** Before every service date in the data set, for the reason above. */
export const REFERENCE_PRICE_EFFECTIVE_FROM = new Date('2026-12-01T00:00:00.000Z');

interface ReferencePriceSeed {
  readonly ingredientCode: string;
  readonly kind: ReferencePriceKind;
  readonly priceRupiah: bigint;
  readonly source: string;
  readonly sourceNote?: string;
}

const KEPBADAN_299_2025 = 'Kepbadan 299/2025';
const PERBADAN_6_2024 = 'Perbadan 6/2024';
const PERBADAN_12_2024 = 'Perbadan 12/2024';

export const REFERENCE_PRICES: readonly ReferencePriceSeed[] = [
  {
    ingredientCode: 'BERAS-MEDIUM',
    kind: 'HET',
    priceRupiah: 13_500n,
    source: KEPBADAN_299_2025,
    sourceNote: 'HET beras medium zona 1 (Jawa)',
  },
  {
    ingredientCode: 'BERAS-PREMIUM',
    kind: 'HET',
    priceRupiah: 14_900n,
    source: KEPBADAN_299_2025,
    sourceNote: 'HET beras premium zona 1 (Jawa)',
  },
  {
    ingredientCode: 'TELUR-AYAM',
    kind: 'HAP',
    priceRupiah: 30_000n,
    source: PERBADAN_6_2024,
    sourceNote: 'HAP telur ayam ras, batas atas',
  },
  {
    ingredientCode: 'AYAM-KARKAS',
    kind: 'HAP',
    priceRupiah: 40_000n,
    source: PERBADAN_6_2024,
    sourceNote: 'HAP daging ayam ras karkas, batas atas',
  },
  {
    ingredientCode: 'BAWANG-MERAH',
    kind: 'HAP',
    priceRupiah: 41_500n,
    source: PERBADAN_12_2024,
    sourceNote: 'HAP bawang merah, batas atas',
  },
  {
    ingredientCode: 'BAWANG-PUTIH',
    kind: 'HAP',
    priceRupiah: 38_000n,
    source: PERBADAN_12_2024,
    sourceNote: 'HAP bawang putih honan, batas atas',
  },
  {
    ingredientCode: 'CABAI-MERAH-KERITING',
    kind: 'HAP',
    priceRupiah: 55_000n,
    source: PERBADAN_12_2024,
    sourceNote: 'HAP cabai merah keriting, batas atas',
  },
  {
    ingredientCode: 'CABAI-RAWIT-MERAH',
    kind: 'HAP',
    priceRupiah: 57_000n,
    source: PERBADAN_12_2024,
    sourceNote: 'HAP cabai rawit merah, batas atas',
  },
  {
    ingredientCode: 'GULA-KONSUMSI',
    kind: 'HAP',
    priceRupiah: 17_500n,
    source: PERBADAN_12_2024,
    sourceNote: 'HAP gula konsumsi, batas atas',
  },
  {
    ingredientCode: 'DAGING-SAPI',
    kind: 'HAP',
    priceRupiah: 140_000n,
    source: PERBADAN_12_2024,
    sourceNote: 'HAP daging sapi paha belakang, batas atas',
  },
];

/**
 * `ReferencePrice` has no single natural key, but
 * `(ingredientId, kind, priceZone, effectiveFrom)` is unique, and that tuple is
 * exactly "the ceiling of this commodity, of this kind, in this zone, from this
 * date". Upserting on it is what makes a second run a no-op instead of ten more
 * rows.
 */
export async function seedReferencePrices(
  prisma: PrismaClient,
  ingredientIdByCode: ReadonlyMap<string, string>,
): Promise<void> {
  for (const price of REFERENCE_PRICES) {
    const ingredientId = ingredientIdByCode.get(price.ingredientCode);
    if (ingredientId === undefined) {
      throw new Error(`Harga acuan menunjuk bahan yang tidak ada: ${price.ingredientCode}`);
    }
    const data = {
      priceRupiah: price.priceRupiah,
      source: price.source,
      sourceNote: price.sourceNote ?? null,
    };
    await prisma.referencePrice.upsert({
      where: {
        ingredientId_kind_priceZone_effectiveFrom: {
          ingredientId,
          kind: price.kind,
          priceZone: SPPG_PRICE_ZONE,
          effectiveFrom: REFERENCE_PRICE_EFFECTIVE_FROM,
        },
      },
      create: {
        ingredientId,
        kind: price.kind,
        priceZone: SPPG_PRICE_ZONE,
        effectiveFrom: REFERENCE_PRICE_EFFECTIVE_FROM,
        ...data,
      },
      update: data,
    });
  }
}
