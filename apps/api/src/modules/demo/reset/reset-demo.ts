import type { Prisma, PrismaClient } from '../../../generated/prisma/client.js';
import { ensureInitialRuleConfig, seedAll } from '../../../seed/index.js';
import type { MockStateStore } from '../../mock/mock-state.store.js';

import { databaseHostOf } from './reset-target.js';

/** What the PRD allows a reset to take. */
export const RESET_LIMIT_MS = 30_000;
/** How long to wait for a connection, and for a run still holding a table. */
const WAIT_MS = 10_000;

/** What a demo writes. Emptied, then given back the rows the seed puts here. */
export const TRANSACTION_TABLES = [
  'RfqDispatch',
  'Quote',
  'PurchaseOrder',
  'GoodsReceipt',
  'Invoice',
  'Payment',
  'SupplierClaim',
  'Approval',
  'ApprovalDecision',
  'AgentRun',
  'AgentStep',
  'AuditEvent',
  'OutboxMessage',
] as const;

/** What a demo reads. Never emptied: the seed writes its values over them. */
export const REFERENCE_TABLES = [
  'Sppg',
  'User',
  'Period',
  'MenuPlan',
  'Ingredient',
  'ReferencePrice',
  'Supplier',
  'StockItem',
  'RuleConfig',
] as const;

const ALL_TABLES = [...TRANSACTION_TABLES, ...REFERENCE_TABLES];

export interface DemoResetRequest {
  prisma: PrismaClient;
  /** Read for its host only, which is all of it that may be reported. */
  databaseUrl: string;
  /** Null from the CLI: what the API process remembers is out of its reach. */
  mockState: MockStateStore | null;
}

export interface DemoResetResult {
  host: string;
  durationMs: number;
  tables: { table: string; before: number; after: number }[];
  mockEntriesCleared: ReturnType<MockStateStore['size']> | null;
}

/**
 * Puts the demo back to its seed (KAN-45). The one function behind both
 * `pnpm demo:reset` and `POST /demo/reset`.
 *
 * One transaction, so a reset that fails or runs past its limit leaves the
 * database as it was instead of half empty in front of a judge. `TRUNCATE` and
 * never `DELETE`: the append-only trigger on the audit trail refuses the
 * latter, and is still there afterwards (DATA.md §1a). `CASCADE` reaches no
 * reference table, because none of them points at a transaction table.
 */
export async function resetDemo(request: DemoResetRequest): Promise<DemoResetResult> {
  const startedAt = performance.now();

  const { before, after } = await request.prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = ${String(WAIT_MS)}`);
      const counted = await countRows(tx);
      await tx.$executeRawUnsafe(
        `TRUNCATE TABLE ${TRANSACTION_TABLES.map(quoted).join(', ')} RESTART IDENTITY CASCADE`,
      );
      await ensureInitialRuleConfig(tx);
      await seedAll(tx);
      return { before: counted, after: await countRows(tx) };
    },
    { maxWait: WAIT_MS, timeout: RESET_LIMIT_MS },
  );

  // After the commit: a reset that rolled back must not forget what it held.
  const mockEntriesCleared = request.mockState?.size() ?? null;
  request.mockState?.reset();

  return {
    host: databaseHostOf(request.databaseUrl),
    durationMs: Math.round(performance.now() - startedAt),
    tables: ALL_TABLES.map((table) => ({
      table,
      before: before.get(table) ?? 0,
      after: after.get(table) ?? 0,
    })),
    mockEntriesCleared,
  };
}

async function countRows(tx: Prisma.TransactionClient): Promise<Map<string, number>> {
  const rows = await tx.$queryRawUnsafe<{ table: string; count: number }[]>(
    ALL_TABLES.map(
      (table) => `SELECT '${table}' AS "table", count(*)::int AS "count" FROM ${quoted(table)}`,
    ).join(' UNION ALL '),
  );
  return new Map(rows.map((row) => [row.table, row.count]));
}

function quoted(table: string): string {
  return `"${table}"`;
}
