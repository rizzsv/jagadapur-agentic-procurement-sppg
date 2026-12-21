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
import {
  INITIAL_RULE_CONFIG_EFFECTIVE_FROM,
  INITIAL_RULE_CONFIG_NOTE,
  INITIAL_RULE_CONFIG_VERSION,
  INITIAL_RULE_PARAMS,
} from '../modules/rules/domain/initial-rule-config.js';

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
 *
 * `RuleConfig` is not listed and must not be: it is append-only (ADR-008), and
 * `ensureInitialRuleConfig` below is how a test gets a parameter row.
 *
 * `AuditEvent` *is* listed, and that is not a hole in its append-only trigger:
 * `TRUNCATE` fires no row-level trigger and needs table ownership, which the
 * application role does not have. Resetting a throwaway database between tests
 * is exactly the case the distinction exists for (T-34).
 */
export async function resetDatabase(prisma: PrismaClient): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "AuditEvent", "ApprovalDecision", "Payment", "Invoice", "GoodsReceipt", "PurchaseOrder", "Approval", "AgentStep", "AgentRun", "User", "RfqDispatch", "Quote", "ReferencePrice", "MenuPlan", "Period", "Supplier", "Ingredient", "Sppg" RESTART IDENTITY CASCADE',
  );
}

/**
 * Version 1 of the rule parameters, inserted only if it is not already there.
 *
 * `resetDatabase` deliberately leaves `RuleConfig` alone, because the table is
 * append-only (ADR-008). In CI the seed has already written version 1; on a
 * developer's machine it may not have. Creating it when it is missing is not a
 * hole in append-only — nothing is updated or deleted — and it is what lets the
 * compliance integration test read a real parameter row rather than a fake.
 */
export async function ensureInitialRuleConfig(prisma: PrismaClient): Promise<void> {
  const existing = await prisma.ruleConfig.findUnique({
    where: { version: INITIAL_RULE_CONFIG_VERSION },
    select: { version: true },
  });
  if (existing !== null) {
    return;
  }
  await prisma.ruleConfig.create({
    data: {
      version: INITIAL_RULE_CONFIG_VERSION,
      effectiveFrom: INITIAL_RULE_CONFIG_EFFECTIVE_FROM,
      params: INITIAL_RULE_PARAMS,
      note: INITIAL_RULE_CONFIG_NOTE,
    },
  });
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
