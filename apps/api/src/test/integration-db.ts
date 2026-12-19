/**
 * The database the integration tests run against (TESTING.md).
 *
 * These tests exist for the things a fake cannot prove: a unique index firing
 * under a real race, a migration that actually applied, a route that is or is
 * not registered. Everything else belongs in a unit test, which needs no
 * database and runs in milliseconds.
 *
 * The target is a throwaway Postgres — docker-compose locally, a service
 * container in CI — never Neon and never anything remote. `DATABASE_URL` is
 * required rather than defaulted: a suite that silently skips when the database
 * is missing is a suite that reports green having tested nothing.
 */

import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from '../generated/prisma/client.js';

/** The connection, or a loud failure naming what to set. */
export function requireDatabaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (url === undefined || url === '') {
    throw new Error(
      'DATABASE_URL harus diisi untuk test integrasi. Jalankan `docker compose up -d postgres` lalu `pnpm --filter @dapurjaga/api test:int`.',
    );
  }
  return url;
}

export function createTestPrisma(): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: requireDatabaseUrl() }),
  });
}

/**
 * Empties what these tests write, in one statement.
 *
 * `TRUNCATE ... CASCADE` rather than a delete per table: the order of deletes
 * is a foreign-key puzzle that breaks every time a relation is added, and this
 * is a throwaway database.
 */
export async function resetDatabase(prisma: PrismaClient): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "RfqDispatch", "Quote", "ReferencePrice", "MenuPlan", "Period", "Supplier", "Ingredient", "Sppg" RESTART IDENTITY CASCADE',
  );
}

export interface IntegrationFixture {
  sppgId: string;
  periodId: string;
  supplierIdByCode: Record<string, string>;
  ingredientIdByCode: Record<string, string>;
}

/** Supplier codes the fixture creates, scenario suppliers included. */
export const FIXTURE_SUPPLIER_CODES = [
  'SUP-001',
  'SUP-002',
  'SUP-JEBAKAN-01',
  'SUP-DIAM-02',
  'SUP-TOLAK-03',
  'SUP-MAHAL-04',
] as const;

/**
 * A kitchen, a period, six suppliers and three commodities.
 *
 * Deliberately not the synthetic seed (T-23): that is someone else's work and
 * these tests must not break when it changes. The scenario codes are included
 * because the behaviour they pin is part of what is under test.
 *
 * Bank columns are filled with obvious placeholders. They are required by the
 * schema and never read by anything in T-28; a test fixture is the one place a
 * fake account string is harmless, and it is still not a real one.
 */
export async function seedFixture(prisma: PrismaClient): Promise<IntegrationFixture> {
  const sppg = await prisma.sppg.create({
    data: {
      code: 'SPPG-TEST',
      name: 'SPPG Uji (fiktif)',
      district: 'Bogor',
      province: 'Jawa Barat',
      priceZone: 1,
    },
    select: { id: true },
  });

  const period = await prisma.period.create({
    data: {
      sppgId: sppg.id,
      sequence: 4,
      startDate: new Date('2026-12-15T00:00:00.000Z'),
      endDate: new Date('2026-12-24T00:00:00.000Z'),
      status: 'ACTIVE',
      ingredientBudgetRupiah: 300_000_000n,
    },
    select: { id: true },
  });

  const supplierIdByCode: Record<string, string> = {};
  for (const code of FIXTURE_SUPPLIER_CODES) {
    const supplier = await prisma.supplier.create({
      data: {
        sppgId: sppg.id,
        code,
        name: `Pemasok ${code} (fiktif)`,
        isLocal: !code.endsWith('002'),
        district: 'Bogor',
        province: 'Jawa Barat',
        bankName: 'BANK FIKTIF',
        bankAccountHash: `hash-${code}`,
        bankAccountLast4: '0000',
      },
      select: { id: true },
    });
    supplierIdByCode[code] = supplier.id;
  }

  const ingredientIdByCode: Record<string, string> = {};
  const commodities = [
    { code: 'BERAS-PREMIUM', name: 'Beras premium', unit: 'KG', isPortalMandatory: true },
    { code: 'BAWANG-MERAH', name: 'Bawang merah', unit: 'KG', isPortalMandatory: false },
  ] as const;

  for (const commodity of commodities) {
    const ingredient = await prisma.ingredient.create({
      data: { ...commodity, category: 'uji' },
      select: { id: true },
    });
    ingredientIdByCode[commodity.code] = ingredient.id;
  }

  const banned = await prisma.ingredient.create({
    data: {
      code: 'MINYAKITA-1L',
      name: 'Minyakita 1 liter',
      unit: 'LITER',
      category: 'minyak',
      isPortalMandatory: true,
      isProhibited: true,
      prohibitedReason: 'Barang subsidi, dilarang oleh R4',
    },
    select: { id: true },
  });
  ingredientIdByCode['MINYAKITA-1L'] = banned.id;

  await prisma.referencePrice.create({
    data: {
      ingredientId: ingredientIdByCode['BERAS-PREMIUM'] ?? '',
      kind: 'HET',
      priceZone: 1,
      priceRupiah: 14_500n,
      effectiveFrom: new Date('2026-12-01T00:00:00.000Z'),
      source: 'Fixture uji, bukan data publik',
    },
  });

  return { sppgId: sppg.id, periodId: period.id, supplierIdByCode, ingredientIdByCode };
}
