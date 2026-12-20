/**
 * Twenty-four fictional suppliers, fifteen of them local (T-23, DATA.md §4).
 *
 * The five scenario codes are spelled exactly as
 * `src/modules/mock/fixtures/scenarios.ts` locks them. A code spelled any other
 * way is not an error: it simply gets default behaviour, so the scenario never
 * appears and the demo quietly loses its point. They are asserted against the
 * mock's own list in the integration test rather than trusted to review.
 *
 * **Bank accounts.** No account number exists anywhere in this file, not even
 * an invented one that looks real. Each supplier gets
 * `sha256('<salt>:<code>')` as its hash and four digits derived from that same
 * hash, so the values are deterministic, obviously synthetic, and carry no
 * number that could be mistaken for an account (SECURITY.md §1, DATA.md §1).
 * The salt is a constant in this file, not an environment variable:
 * determinism that depends on configuration is not determinism.
 *
 * Written by hand rather than with Faker. The brief allows either; by hand adds
 * no dependency, and the fifteen-of-twenty-four local split and the one
 * supplier whose account changes are facts the reader can check here directly.
 */

import { createHash } from 'node:crypto';

import type { PrismaClient } from '../../src/generated/prisma/client.js';

/** Fictional, and fixed in code so two runs produce identical hashes. */
const BANK_HASH_SALT = 'dapurjaga-demo-sintetis';

/**
 * A supplier whose bank account changed between the paid period and now, which
 * is what G4 refuses (T-43). The payment in the previous period keeps the
 * `v1` hash; the supplier row below carries `v2`.
 */
export const CHANGED_ACCOUNT_SUPPLIER_CODE = 'SUP-SEGAR-07';

/** The hash that supplier's `Payment` snapshot still holds. */
export function previousBankAccountHash(code: string): string {
  return createHash('sha256').update(`${BANK_HASH_SALT}:${code}:v1`).digest('hex');
}

function bankAccountHash(code: string, version: string): string {
  return createHash('sha256').update(`${BANK_HASH_SALT}:${code}:${version}`).digest('hex');
}

/** Four digits taken from the hash: synthetic, and stable across runs. */
function bankAccountLast4(hash: string): string {
  const digits = hash.replace(/\D/g, '');
  return digits.length >= 4 ? digits.slice(0, 4) : `${digits}0000`.slice(0, 4);
}

interface SupplierSeed {
  readonly code: string;
  readonly name: string;
  readonly isLocal: boolean;
  readonly district: string;
  readonly province: string;
  readonly bankName: string;
  readonly contactLabel: string;
  /** Which account generation the supplier is on; only SUP-SEGAR-07 is `v2`. */
  readonly accountVersion?: string;
}

const LOCAL_DISTRICT = 'Kabupaten Bogor';
const LOCAL_PROVINCE = 'Jawa Barat';

export const SUPPLIERS: readonly SupplierSeed[] = [
  // --- fifteen ordinary suppliers ----------------------------------------
  // Eleven local and four from outside the district. Fifteen is what R2's
  // floor of 15 needs when every supplier answers; the four added below are
  // what it needs when they answer the way the mock makes them.
  {
    code: 'SUP-TANI-01',
    name: 'CV Tani Makmur Sejahtera',
    isLocal: true,
    district: LOCAL_DISTRICT,
    province: LOCAL_PROVINCE,
    bankName: 'Bank Daerah Demo',
    contactLabel: 'Bagian penjualan',
  },
  {
    code: 'SUP-PANGAN-02',
    name: 'UD Sumber Pangan Lestari',
    isLocal: true,
    district: LOCAL_DISTRICT,
    province: LOCAL_PROVINCE,
    bankName: 'Bank Daerah Demo',
    contactLabel: 'Bagian penjualan',
  },
  {
    code: 'SUP-BOGA-03',
    name: 'CV Boga Nusantara',
    isLocal: true,
    district: LOCAL_DISTRICT,
    province: LOCAL_PROVINCE,
    bankName: 'Bank Demo Niaga',
    contactLabel: 'Admin pemesanan',
  },
  {
    code: 'SUP-TERNAK-04',
    name: 'UD Ternak Rakyat Mandiri',
    isLocal: true,
    district: LOCAL_DISTRICT,
    province: LOCAL_PROVINCE,
    bankName: 'Bank Demo Niaga',
    contactLabel: 'Admin pemesanan',
  },
  {
    code: 'SUP-SAYUR-05',
    name: 'Koperasi Sayur Segar Bersama',
    isLocal: true,
    district: LOCAL_DISTRICT,
    province: LOCAL_PROVINCE,
    bankName: 'Bank Daerah Demo',
    contactLabel: 'Pengurus koperasi',
  },
  {
    code: 'SUP-LAUT-06',
    name: 'UD Hasil Laut Pantura',
    isLocal: false,
    district: 'Kabupaten Indramayu',
    province: LOCAL_PROVINCE,
    bankName: 'Bank Demo Niaga',
    contactLabel: 'Bagian penjualan',
  },
  {
    code: 'SUP-SEGAR-07',
    name: 'CV Segar Setiap Hari',
    isLocal: true,
    district: LOCAL_DISTRICT,
    province: LOCAL_PROVINCE,
    bankName: 'Bank Daerah Demo',
    contactLabel: 'Bagian penjualan',
    accountVersion: 'v2',
  },
  {
    code: 'SUP-BUMBU-08',
    name: 'UD Bumbu Dapur Nusantara',
    isLocal: true,
    district: LOCAL_DISTRICT,
    province: LOCAL_PROVINCE,
    bankName: 'Bank Demo Niaga',
    contactLabel: 'Admin pemesanan',
  },
  {
    code: 'SUP-BERAS-09',
    name: 'CV Gudang Beras Parahyangan',
    isLocal: false,
    district: 'Kabupaten Karawang',
    province: LOCAL_PROVINCE,
    bankName: 'Bank Daerah Demo',
    contactLabel: 'Bagian penjualan',
  },
  {
    code: 'SUP-BUAH-10',
    name: 'UD Buah Kebun Kita',
    isLocal: true,
    district: LOCAL_DISTRICT,
    province: LOCAL_PROVINCE,
    bankName: 'Bank Demo Niaga',
    contactLabel: 'Bagian penjualan',
  },
  {
    code: 'SUP-PROTEIN-11',
    name: 'CV Protein Harian',
    isLocal: true,
    district: LOCAL_DISTRICT,
    province: LOCAL_PROVINCE,
    bankName: 'Bank Daerah Demo',
    contactLabel: 'Admin pemesanan',
  },
  {
    code: 'SUP-GROSIR-12',
    name: 'CV Grosir Sembako Timur',
    isLocal: false,
    district: 'Kota Bekasi',
    province: LOCAL_PROVINCE,
    bankName: 'Bank Demo Niaga',
    contactLabel: 'Bagian penjualan',
  },
  {
    code: 'SUP-KEDELAI-13',
    name: 'UD Olahan Kedelai Sentosa',
    isLocal: true,
    district: LOCAL_DISTRICT,
    province: LOCAL_PROVINCE,
    bankName: 'Bank Daerah Demo',
    contactLabel: 'Bagian produksi',
  },
  {
    code: 'SUP-SUSU-14',
    name: 'Koperasi Peternak Susu Lembang',
    isLocal: false,
    district: 'Kabupaten Bandung Barat',
    province: LOCAL_PROVINCE,
    bankName: 'Bank Demo Niaga',
    contactLabel: 'Pengurus koperasi',
  },
  {
    code: 'SUP-ANEKA-15',
    name: 'UD Aneka Kebutuhan Dapur',
    isLocal: true,
    district: LOCAL_DISTRICT,
    province: LOCAL_PROVINCE,
    bankName: 'Bank Daerah Demo',
    contactLabel: 'Admin pemesanan',
  },

  // --- four more ordinary suppliers, for R2 on a one-day plan -------------
  // R2 asks for at least fifteen distinct suppliers in the draft set, and one
  // round of `request_quotes` only ever reaches the suppliers that answer that
  // day: roughly 73% of the ordinary ones, since the mock has 12% refuse and
  // 15% stay silent. Fifteen ordinary suppliers therefore produced about
  // eleven answers, and with the three scenario suppliers that do answer the
  // one-day allocation came to fourteen — one short of the floor, so every
  // demo run ended `INFEASIBLE` on a plan that was otherwise sound.
  //
  // Four more ordinary suppliers, nineteen in all, put the worst service date
  // of the active period at sixteen answers: one above the floor, so a single
  // unlucky refusal does not take the demo back under it. Three of the four
  // are local, which holds the local share at 15 of 24 (62.5%, DATA.md §4).
  // Their commodity spread is derived from the codes by the mock, as every
  // supplier's is; these four were chosen so that between them they carry the
  // five commodities the ten-day allocation ran shortest of.
  {
    code: 'SUP-GUNA-16',
    name: 'UD Guna Tani Sejahtera',
    isLocal: true,
    district: LOCAL_DISTRICT,
    province: LOCAL_PROVINCE,
    bankName: 'Bank Daerah Demo',
    contactLabel: 'Bagian penjualan',
  },
  {
    code: 'SUP-REJEKI-17',
    name: 'CV Rejeki Pangan Bersama',
    isLocal: true,
    district: LOCAL_DISTRICT,
    province: LOCAL_PROVINCE,
    bankName: 'Bank Demo Niaga',
    contactLabel: 'Admin pemesanan',
  },
  {
    code: 'SUP-HIJAU-18',
    name: 'Koperasi Tani Hijau Lestari',
    isLocal: true,
    district: LOCAL_DISTRICT,
    province: LOCAL_PROVINCE,
    bankName: 'Bank Daerah Demo',
    contactLabel: 'Pengurus koperasi',
  },
  {
    code: 'SUP-TANAM-19',
    name: 'UD Tanam Panen Mandiri',
    isLocal: false,
    district: 'Kabupaten Sukabumi',
    province: LOCAL_PROVINCE,
    bankName: 'Bank Demo Niaga',
    contactLabel: 'Bagian penjualan',
  },

  // --- five scenario suppliers (DATA.md §4) -------------------------------
  // The codes are the contract with the mocks; the names are only labels.
  {
    code: 'SUP-JEBAKAN-01',
    name: 'CV Penawaran Menggoda',
    isLocal: false,
    district: 'Kota Depok',
    province: LOCAL_PROVINCE,
    bankName: 'Bank Demo Niaga',
    contactLabel: 'Bagian penjualan',
  },
  {
    code: 'SUP-DIAM-02',
    name: 'UD Tidak Pernah Membalas',
    isLocal: false,
    district: 'Kota Depok',
    province: LOCAL_PROVINCE,
    bankName: 'Bank Demo Niaga',
    contactLabel: 'Bagian penjualan',
  },
  {
    code: 'SUP-TOLAK-03',
    name: 'CV Stok Selalu Habis',
    isLocal: false,
    district: 'Kota Depok',
    province: LOCAL_PROVINCE,
    bankName: 'Bank Demo Niaga',
    contactLabel: 'Bagian penjualan',
  },
  // Local, as DATA.md §4 specifies: the expensive-chilli scenario has to show
  // that R1 blocks a local supplier too, or R3's preference would read as a
  // licence to overpay.
  {
    code: 'SUP-MAHAL-04',
    name: 'UD Harga Di Atas Acuan',
    isLocal: true,
    district: LOCAL_DISTRICT,
    province: LOCAL_PROVINCE,
    bankName: 'Bank Daerah Demo',
    contactLabel: 'Bagian penjualan',
  },
  {
    code: 'SUP-BAYARGAGAL-05',
    name: 'CV Rekening Bermasalah',
    isLocal: false,
    district: 'Kota Depok',
    province: LOCAL_PROVINCE,
    bankName: 'Bank Demo Niaga',
    contactLabel: 'Bagian penjualan',
  },
];

export async function seedSuppliers(
  prisma: PrismaClient,
  sppgId: string,
): Promise<Map<string, string>> {
  const byCode = new Map<string, string>();
  for (const supplier of SUPPLIERS) {
    const version = supplier.accountVersion ?? 'v1';
    const hash = bankAccountHash(supplier.code, version);
    const data = {
      sppgId,
      name: supplier.name,
      isLocal: supplier.isLocal,
      district: supplier.district,
      province: supplier.province,
      contactLabel: supplier.contactLabel,
      bankName: supplier.bankName,
      bankAccountHash: hash,
      bankAccountLast4: bankAccountLast4(hash),
      // Only the supplier whose account changed carries a change date. Setting
      // one on everybody would make the G4 scenario indistinguishable from
      // ordinary data.
      bankAccountUpdatedAt: version === 'v1' ? null : new Date('2026-12-28T03:00:00.000Z'),
      isActive: true,
    };
    const row = await prisma.supplier.upsert({
      where: { code: supplier.code },
      create: { code: supplier.code, ...data },
      update: data,
      select: { id: true },
    });
    byCode.set(supplier.code, row.id);
  }
  return byCode;
}
