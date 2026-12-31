/**
 * `demo:reset` after a real run (KAN-45).
 *
 * The run is what makes the test mean something: it is what overwrites the
 * seeded Minyakita quote, claims the day's RFQs and starts an audit chain. A
 * reset proved on a database nobody had used would prove that the seed runs.
 */

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import type { INestApplicationContext } from '@nestjs/common';
import type { UserRole } from '@dapurjaga/shared';

import type { PrismaClient } from '../generated/prisma/client.js';
import { AgentRunService } from '../modules/agent/application/agent-run.service.js';
import { RunStreamService } from '../modules/agent/application/run-stream.service.js';
import { ApprovalService } from '../modules/approval/application/approval.service.js';
import { AuditService } from '../modules/audit/application/audit.service.js';
import {
  REFERENCE_TABLES,
  RESET_LIMIT_MS,
  resetDemo,
  TRANSACTION_TABLES,
} from '../modules/demo/reset/reset-demo.js';
import { MockStateStore } from '../modules/mock/mock-state.store.js';
import {
  MINYAKITA_LISTING_NAME,
  MINYAKITA_SUPPLIER_CODE,
  seedAll,
  SHORTFALL_PO_NUMBER,
  SHORTFALL_RECEIPT_ID,
} from '../../prisma/seed/index.js';

import { createDemoContext, runDemoGoal } from './demo-app.js';
import {
  createTestPrisma,
  ensureInitialRuleConfig,
  requireDatabaseUrl,
  resetDatabase,
} from './integration-db.js';

const GOLDEN_TOTAL = 25_776_112n;
const GENESIS_HASH = '0'.repeat(64);
/** What the seed itself puts in the transaction tables (scenarios 1 to 4, T-43's and T-50's invoices). */
const SEEDED_TRANSACTIONS = {
  Quote: 2,
  PurchaseOrder: 13,
  GoodsReceipt: 13,
  Invoice: 13,
  Payment: 1,
};

/** Columns stamped by the database, which differ on every write by design. */
const STAMPS = new Set(['createdAt', 'updatedAt']);

describe('demo:reset', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    prisma = createTestPrisma();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    await prisma.stockItem.deleteMany();
    await ensureInitialRuleConfig(prisma);
    await seedAll(prisma);
  });

  async function reset(mockState: MockStateStore | null = null) {
    return resetDemo({ prisma, databaseUrl: requireDatabaseUrl(), mockState });
  }

  /** Every reference row, ids included: a reset must not even renumber them. */
  async function referenceRows(): Promise<Record<string, unknown[]>> {
    const rows: Record<string, unknown[]> = {};
    for (const table of REFERENCE_TABLES) {
      const found = await prisma.$queryRawUnsafe<Record<string, unknown>[]>(
        `SELECT * FROM "${table}" ORDER BY "id"`,
      );
      rows[table] = found.map((row) =>
        Object.fromEntries(Object.entries(row).filter(([column]) => !STAMPS.has(column))),
      );
    }
    return rows;
  }

  async function transactionCounts(): Promise<Record<string, number>> {
    const counts: Record<string, number> = {};
    for (const table of TRANSACTION_TABLES) {
      const [row] = await prisma.$queryRawUnsafe<{ count: number }[]>(
        `SELECT count(*)::int AS "count" FROM "${table}"`,
      );
      if (row !== undefined && row.count > 0) {
        counts[table] = row.count;
      }
    }
    return counts;
  }

  async function minyakitaQuote() {
    return prisma.quote.findFirst({
      where: { supplier: { code: MINYAKITA_SUPPLIER_CODE }, ingredient: { code: 'MINYAK-GORENG' } },
      select: { status: true, unitPriceRupiah: true, supplierNote: true, agentRunId: true },
    });
  }

  it('should account for every table in the schema', async () => {
    const tables = await prisma.$queryRaw<{ name: string }[]>`
      SELECT table_name AS "name" FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name <> '_prisma_migrations'`;

    expect([...TRANSACTION_TABLES, ...REFERENCE_TABLES].sort()).toEqual(
      tables.map((table) => table.name).sort(),
    );
  });

  it('should put the database back to the seed after a full run, twice over', async () => {
    const seededReference = await referenceRows();
    const seededTrap = await minyakitaQuote();
    expect(await transactionCounts()).toEqual(SEEDED_TRANSACTIONS);

    const app = await createDemoContext();
    try {
      await runDemoGoal(app);
      expect((await transactionCounts()).AuditEvent).toBeGreaterThan(0);
      // Reference rows a demo can change by hand or by a later gate.
      await prisma.period.updateMany({
        data: { lockedAt: new Date(), carryOutRupiah: 5n, status: 'LOCKED' },
      });
      await prisma.supplier.updateMany({ data: { isActive: false, bankAccountLast4: '0000' } });
      await prisma.quote.updateMany({ data: { supplierNote: 'tertimpa' } });

      const first = await reset();

      expect(await transactionCounts()).toEqual(SEEDED_TRANSACTIONS);
      expect(await referenceRows()).toEqual(seededReference);
      expect(await minyakitaQuote()).toEqual(seededTrap);
      expect(seededTrap?.supplierNote).toContain(MINYAKITA_LISTING_NAME);
      expect(first.durationMs).toBeLessThan(RESET_LIMIT_MS);

      const second = await reset();

      expect(await transactionCounts()).toEqual(SEEDED_TRANSACTIONS);
      expect(await referenceRows()).toEqual(seededReference);
      expect(await minyakitaQuote()).toEqual(seededTrap);
      expect(second.tables.map(({ table, after }) => ({ table, after }))).toEqual(
        first.tables.map(({ table, after }) => ({ table, after })),
      );
      // The second reset found exactly what the first one left.
      for (const { before, after } of second.tables) {
        expect(before).toBe(after);
      }
    } finally {
      await app.close();
    }
  });

  it('should let the same demo run again, on a new and valid audit chain', async () => {
    const app = await createDemoContext();
    try {
      await runDemoGoal(app);
      await reset(app.get(MockStateStore));

      const runId = await runDemoGoal(app);

      const drafts = await prisma.purchaseOrder.findMany({ where: { status: 'DRAFT' } });
      expect(drafts.reduce((sum, draft) => sum + draft.totalRupiah, 0n)).toBe(GOLDEN_TOTAL);
      const first = await prisma.auditEvent.findFirstOrThrow({ orderBy: { seq: 'asc' } });
      expect(first).toMatchObject({ seq: 1, prevHash: GENESIS_HASH, runId });
      expect(await app.get(AuditService).verifyActive()).toMatchObject({ valid: true });
      // The append-only trigger survived the TRUNCATE.
      await expect(prisma.auditEvent.deleteMany()).rejects.toThrow();
    } finally {
      await app.close();
    }
  });

  it('should let the same delivery be claimed again', async () => {
    const seeded = await prisma.goodsReceipt.findUniqueOrThrow({
      where: { id: SHORTFALL_RECEIPT_ID },
      include: { purchaseOrder: { include: { invoices: true } } },
    });
    const app = await createDemoContext();
    try {
      for (let round = 0; round < 2; round += 1) {
        await claimShortfall(app);
        expect(await prisma.supplierClaim.count({ where: { status: 'SENT' } })).toBe(1);

        await reset(app.get(MockStateStore));

        expect(await transactionCounts()).toEqual(SEEDED_TRANSACTIONS);
        const again = await prisma.goodsReceipt.findUniqueOrThrow({
          where: { id: SHORTFALL_RECEIPT_ID },
          include: { purchaseOrder: { include: { invoices: true } } },
        });
        expect(again.lines).toEqual(seeded.lines);
        expect(again.status).toBe('SHORT');
        expect(again.purchaseOrder.invoices).toMatchObject([
          { number: seeded.purchaseOrder.invoices[0]?.number, status: 'RECEIVED' },
        ]);
      }
    } finally {
      await app.close();
    }
  });

  /** One claim run, from its goal to the supplier's portal. */
  async function claimShortfall(app: INestApplicationContext): Promise<void> {
    const userOf = async (role: UserRole) => {
      const { id, sppgId } = await prisma.user.findFirstOrThrow({ where: { role } });
      return { userId: id, sppgId, role };
    };
    const { runId } = await app
      .get(AgentRunService, { strict: false })
      .start(
        { goal: `Tindak lanjuti barang kurang ${SHORTFALL_PO_NUMBER}.` },
        await userOf('PENGAWAS_KEUANGAN'),
      );
    await until(() =>
      prisma.agentStep.count({ where: { agentRunId: runId, toolName: 'request_approval' } }),
    );
    const { id, payloadHash } = await prisma.approval.findFirstOrThrow({ where: { runId } });
    await app.get(ApprovalService, { strict: false }).decide({
      approvalId: id,
      user: await userOf('KEPALA_SPPG'),
      body: { decision: 'APPROVE', payloadHash },
    });
    const stream = await app.get(RunStreamService, { strict: false }).open(runId);
    const panel = stream.subscribe();
    await until(() => prisma.agentRun.count({ where: { id: runId, status: 'COMPLETED' } }));
    panel.unsubscribe();
  }

  async function until(count: () => Promise<number>): Promise<void> {
    const deadline = Date.now() + 15_000;
    while ((await count()) === 0) {
      if (Date.now() > deadline) {
        throw new Error('Belum terjadi dalam 15 detik.');
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  it('should empty the mock state and say how much was in it', async () => {
    const mockState = new MockStateStore();
    mockState.rememberRfqResponse({
      rfqId: 'rfq-1',
      supplierId: 'sup-1',
      supplierCode: 'SUP-001',
      serviceDate: '2027-01-04',
      outcome: 'NO_RESPONSE',
      supplierNote: null,
      respondedAt: null,
      lines: [],
    });

    const result = await reset(mockState);

    expect(result.mockEntriesCleared).toEqual({
      purchaseOrderAcks: 0,
      payments: 0,
      rfqResponses: 1,
      supplierClaimAcks: 0,
    });
    expect(mockState.size().rfqResponses).toBe(0);
    expect((await reset()).mockEntriesCleared).toBeNull();
  });

  describe('CLI', () => {
    const databaseUrl = requireDatabaseUrl();
    const host = new URL(databaseUrl).hostname;

    function runCli(confirm: string | undefined) {
      const { DEMO_RESET_CONFIRM: _dropped, ...inherited } = process.env;
      return spawnSync(process.execPath, ['--import', 'tsx', 'src/scripts/demo-reset.ts'], {
        cwd: fileURLToPath(new URL('../..', import.meta.url)),
        env: {
          ...inherited,
          DATABASE_URL: databaseUrl,
          DIRECT_DATABASE_URL: databaseUrl,
          ...(confirm === undefined ? {} : { DEMO_RESET_CONFIRM: confirm }),
        },
        encoding: 'utf8',
      });
    }

    it.each([
      ['without DEMO_RESET_CONFIRM', undefined],
      ['with another host', 'ep-produksi.neon.tech'],
    ])('should exit 1 %s and leave the database alone', async (_case, confirm) => {
      await prisma.quote.updateMany({ data: { supplierNote: 'belum direset' } });

      const result = runCli(confirm);

      expect(result.status).toBe(1);
      expect(result.stderr).toContain(host);
      expect(result.stdout + result.stderr).not.toContain(databaseUrl);
      expect(await prisma.quote.count({ where: { supplierNote: 'belum direset' } })).toBe(2);
    });

    it('should reset and print the host, the rows and the duration', async () => {
      await prisma.quote.updateMany({ data: { supplierNote: 'belum direset' } });

      const result = runCli(host);

      expect(result.stderr).toBe('');
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(host);
      expect(result.stdout).toMatch(/Quote\s+2 -> 2/u);
      expect(result.stdout).toMatch(/selesai dalam \d+,\d detik/u);
      expect(result.stdout).not.toContain(databaseUrl);
      expect(await prisma.quote.count({ where: { supplierNote: 'belum direset' } })).toBe(0);
    });
  });
});
