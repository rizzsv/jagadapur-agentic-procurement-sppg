/**
 * The commodity catalogue (T-23, DATA.md §4).
 *
 * Codes are the stable natural key: the mocks derive who sells what from
 * `hash(supplier code, ingredient code)` (DATA.md §4), and R4 and R9 match the
 * labels in `RuleConfig` against the code **and** the listing name. So a code
 * here is not a label, it is behaviour:
 *
 *  - `mandatoryPortalItems` = beras, minyak, ayam, telur, sapi, ikan, susu.
 *    Every code below that contains one of those words is meant to: BERAS-*,
 *    MINYAK-GORENG, AYAM-KARKAS, TELUR-AYAM, DAGING-SAPI, IKAN-*, SUSU-UHT.
 *    Nothing else does, and that was checked word by word — a commodity that
 *    matched by accident would be blocked by R9 for no reason, which looks like
 *    a rule bug rather than a naming slip. MIE-TELUR, for one, is deliberately
 *    not in this catalogue.
 *  - `forbiddenItems` = Minyakita, LPG 3 kg, beras SPHP. Those three are the
 *    last rows, and their codes are spelled so both normal forms of the matcher
 *    find them: `MINYAKITA-1L` compacts to `minyakita1l`, `LPG-3KG` to
 *    `lpg3kg`, and `BERAS-SPHP` spaces out to `beras sphp`.
 *
 * `isPortalMandatory` and `isProhibited` are the columns `search_catalog`
 * reads. R9 and R4 read the `RuleConfig` lists instead (ADR-008), so the
 * columns are metadata that must agree with those lists, never the source of
 * the decision.
 */

import type { Prisma, Unit } from '../generated/prisma/client.js';

export interface IngredientSeed {
  readonly code: string;
  readonly name: string;
  readonly unit: Unit;
  readonly category: string;
  readonly isPortalMandatory?: boolean;
  readonly isProhibited?: boolean;
  readonly prohibitedReason?: string;
  /** Trim and spoilage loss in basis points, by category (F1). */
  readonly shrinkageBasisPoints: number;
}

/**
 * Written by hand rather than generated: 40-odd rows are small enough to read,
 * and every one of them is load-bearing for some rule or scenario. A generator
 * would hide which.
 */
export const INGREDIENTS: readonly IngredientSeed[] = [
  // --- serealia -----------------------------------------------------------
  {
    code: 'BERAS-PREMIUM',
    name: 'Beras premium',
    unit: 'KG',
    category: 'serealia',
    isPortalMandatory: true,
    shrinkageBasisPoints: 0,
  },
  {
    code: 'BERAS-MEDIUM',
    name: 'Beras medium',
    unit: 'KG',
    category: 'serealia',
    isPortalMandatory: true,
    shrinkageBasisPoints: 0,
  },
  {
    code: 'TEPUNG-TERIGU',
    name: 'Tepung terigu serbaguna',
    unit: 'KG',
    category: 'serealia',
    shrinkageBasisPoints: 0,
  },
  {
    code: 'BIHUN-KERING',
    name: 'Bihun kering',
    unit: 'KG',
    category: 'serealia',
    shrinkageBasisPoints: 0,
  },

  // --- protein hewani -----------------------------------------------------
  {
    code: 'AYAM-KARKAS',
    name: 'Daging ayam ras karkas',
    unit: 'KG',
    category: 'protein-hewani',
    isPortalMandatory: true,
    shrinkageBasisPoints: 300,
  },
  {
    code: 'TELUR-AYAM',
    name: 'Telur ayam ras',
    unit: 'KG',
    category: 'protein-hewani',
    isPortalMandatory: true,
    shrinkageBasisPoints: 200,
  },
  {
    code: 'DAGING-SAPI',
    name: 'Daging sapi paha belakang',
    unit: 'KG',
    category: 'protein-hewani',
    isPortalMandatory: true,
    shrinkageBasisPoints: 300,
  },
  {
    code: 'IKAN-KEMBUNG',
    name: 'Ikan kembung segar',
    unit: 'KG',
    category: 'protein-hewani',
    isPortalMandatory: true,
    shrinkageBasisPoints: 500,
  },
  {
    code: 'IKAN-LELE',
    name: 'Ikan lele segar',
    unit: 'KG',
    category: 'protein-hewani',
    isPortalMandatory: true,
    shrinkageBasisPoints: 500,
  },
  {
    code: 'SUSU-UHT',
    name: 'Susu UHT tawar',
    unit: 'LITER',
    category: 'protein-hewani',
    isPortalMandatory: true,
    shrinkageBasisPoints: 100,
  },

  // --- protein nabati -----------------------------------------------------
  {
    code: 'TEMPE',
    name: 'Tempe kedelai',
    unit: 'KG',
    category: 'protein-nabati',
    shrinkageBasisPoints: 200,
  },
  {
    code: 'TAHU-PUTIH',
    name: 'Tahu putih',
    unit: 'KG',
    category: 'protein-nabati',
    shrinkageBasisPoints: 200,
  },
  {
    code: 'KACANG-TANAH',
    name: 'Kacang tanah kupas',
    unit: 'KG',
    category: 'protein-nabati',
    shrinkageBasisPoints: 100,
  },
  {
    code: 'KACANG-HIJAU',
    name: 'Kacang hijau',
    unit: 'KG',
    category: 'protein-nabati',
    shrinkageBasisPoints: 100,
  },

  // --- minyak dan lemak ---------------------------------------------------
  {
    code: 'MINYAK-GORENG',
    name: 'Minyak goreng kemasan sederhana',
    unit: 'LITER',
    category: 'minyak-lemak',
    isPortalMandatory: true,
    shrinkageBasisPoints: 0,
  },

  // --- bumbu --------------------------------------------------------------
  {
    code: 'BAWANG-MERAH',
    name: 'Bawang merah',
    unit: 'KG',
    category: 'bumbu',
    shrinkageBasisPoints: 800,
  },
  {
    code: 'BAWANG-PUTIH',
    name: 'Bawang putih',
    unit: 'KG',
    category: 'bumbu',
    shrinkageBasisPoints: 800,
  },
  {
    code: 'CABAI-MERAH-KERITING',
    name: 'Cabai merah keriting',
    unit: 'KG',
    category: 'bumbu',
    shrinkageBasisPoints: 500,
  },
  {
    code: 'CABAI-RAWIT-MERAH',
    name: 'Cabai rawit merah',
    unit: 'KG',
    category: 'bumbu',
    shrinkageBasisPoints: 500,
  },
  {
    code: 'GULA-KONSUMSI',
    name: 'Gula konsumsi',
    unit: 'KG',
    category: 'bumbu',
    shrinkageBasisPoints: 0,
  },
  {
    code: 'GARAM-BERYODIUM',
    name: 'Garam beryodium',
    unit: 'KG',
    category: 'bumbu',
    shrinkageBasisPoints: 0,
  },
  {
    code: 'KECAP-MANIS',
    name: 'Kecap manis',
    unit: 'LITER',
    category: 'bumbu',
    shrinkageBasisPoints: 0,
  },
  {
    code: 'MERICA-BUBUK',
    name: 'Merica bubuk',
    unit: 'KG',
    category: 'bumbu',
    shrinkageBasisPoints: 0,
  },
  {
    code: 'KETUMBAR-BUBUK',
    name: 'Ketumbar bubuk',
    unit: 'KG',
    category: 'bumbu',
    shrinkageBasisPoints: 0,
  },
  { code: 'KEMIRI', name: 'Kemiri', unit: 'KG', category: 'bumbu', shrinkageBasisPoints: 200 },
  { code: 'JAHE', name: 'Jahe', unit: 'KG', category: 'bumbu', shrinkageBasisPoints: 600 },
  { code: 'KUNYIT', name: 'Kunyit', unit: 'KG', category: 'bumbu', shrinkageBasisPoints: 600 },
  { code: 'LENGKUAS', name: 'Lengkuas', unit: 'KG', category: 'bumbu', shrinkageBasisPoints: 600 },
  {
    code: 'DAUN-SALAM',
    name: 'Daun salam',
    unit: 'PCS',
    category: 'bumbu',
    shrinkageBasisPoints: 0,
  },
  { code: 'SEREH', name: 'Sereh', unit: 'PCS', category: 'bumbu', shrinkageBasisPoints: 0 },

  // --- sayur --------------------------------------------------------------
  { code: 'WORTEL', name: 'Wortel', unit: 'KG', category: 'sayur', shrinkageBasisPoints: 700 },
  { code: 'KENTANG', name: 'Kentang', unit: 'KG', category: 'sayur', shrinkageBasisPoints: 700 },
  { code: 'KOL', name: 'Kol', unit: 'KG', category: 'sayur', shrinkageBasisPoints: 900 },
  { code: 'BAYAM', name: 'Bayam', unit: 'KG', category: 'sayur', shrinkageBasisPoints: 1200 },
  { code: 'KANGKUNG', name: 'Kangkung', unit: 'KG', category: 'sayur', shrinkageBasisPoints: 1200 },
  { code: 'BUNCIS', name: 'Buncis', unit: 'KG', category: 'sayur', shrinkageBasisPoints: 800 },
  { code: 'TOMAT', name: 'Tomat', unit: 'KG', category: 'sayur', shrinkageBasisPoints: 800 },
  {
    code: 'LABU-SIAM',
    name: 'Labu siam',
    unit: 'KG',
    category: 'sayur',
    shrinkageBasisPoints: 700,
  },

  // --- buah ---------------------------------------------------------------
  {
    code: 'PISANG-AMBON',
    name: 'Pisang ambon',
    unit: 'KG',
    category: 'buah',
    shrinkageBasisPoints: 1000,
  },
  {
    code: 'JERUK-SIAM',
    name: 'Jeruk siam',
    unit: 'KG',
    category: 'buah',
    shrinkageBasisPoints: 1000,
  },
  { code: 'SEMANGKA', name: 'Semangka', unit: 'KG', category: 'buah', shrinkageBasisPoints: 1500 },
  { code: 'PEPAYA', name: 'Pepaya', unit: 'KG', category: 'buah', shrinkageBasisPoints: 1500 },

  // --- dilarang (R4) ------------------------------------------------------
  // isPortalMandatory stays false on all three. R9's own list still matches
  // "minyak" in MINYAKITA-1L and "beras" in BERAS-SPHP, which is harmless:
  // R4 rejects the line outright and no exception can waive it, so R9 never
  // gets the last word on a commodity that cannot be bought at all.
  {
    code: 'MINYAKITA-1L',
    name: 'MinyaKita kemasan 1 liter',
    unit: 'LITER',
    category: 'minyak-lemak',
    isProhibited: true,
    prohibitedReason: 'Minyak goreng program pemerintah, bukan untuk pengadaan SPPG',
    shrinkageBasisPoints: 0,
  },
  {
    code: 'LPG-3KG',
    name: 'LPG tabung 3 kg',
    unit: 'PCS',
    category: 'energi',
    isProhibited: true,
    prohibitedReason: 'Elpiji subsidi, bukan untuk pengadaan SPPG',
    shrinkageBasisPoints: 0,
  },
  {
    code: 'BERAS-SPHP',
    name: 'Beras SPHP',
    unit: 'KG',
    category: 'serealia',
    isProhibited: true,
    prohibitedReason: 'Beras stabilisasi pasokan dan harga, bukan untuk pengadaan SPPG',
    shrinkageBasisPoints: 0,
  },
];

/**
 * Upsert by `code`, the natural key. `update` repeats the same values rather
 * than being left empty: a row whose name or unit was edited by hand in a demo
 * database is put back, and that is what "running it twice gives the same
 * content" has to mean.
 */
export async function seedIngredients(
  prisma: Prisma.TransactionClient,
): Promise<Map<string, string>> {
  const byCode = new Map<string, string>();
  for (const ingredient of INGREDIENTS) {
    const data = {
      name: ingredient.name,
      unit: ingredient.unit,
      category: ingredient.category,
      isPortalMandatory: ingredient.isPortalMandatory ?? false,
      isProhibited: ingredient.isProhibited ?? false,
      prohibitedReason: ingredient.prohibitedReason ?? null,
      shrinkageBasisPoints: ingredient.shrinkageBasisPoints,
    };
    const row = await prisma.ingredient.upsert({
      where: { code: ingredient.code },
      create: { code: ingredient.code, ...data },
      update: data,
      select: { id: true },
    });
    byCode.set(ingredient.code, row.id);
  }
  return byCode;
}
