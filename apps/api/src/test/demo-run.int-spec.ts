/**
 * The run the judges are shown, on the demo's own clock (KAN-45).
 *
 * Nothing here injects a time. The other integration tests pin every clock by
 * hand, which is exactly why they stayed green while the smoke run bought the
 * same day's food for four million rupiah more: what has to be proved is that
 * `DEMO_AS_OF` alone, through the application's own wiring, fixes the outcome.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import type { INestApplicationContext } from '@nestjs/common';

import type { PrismaClient } from '../generated/prisma/client.js';
import { AuditService } from '../modules/audit/application/audit.service.js';
import { seedAll } from '../../prisma/seed/index.js';

import { createDemoContext, DEMO_AS_OF, runDemoGoal } from './demo-app.js';
import { createTestPrisma, ensureInitialRuleConfig, resetDatabase } from './integration-db.js';

const GOLDEN = { drafts: 15, totalRupiah: 25_776_112n };
const TWELVE_HOURS_MS = 12 * 3_600_000;

describe('run demo dengan DEMO_AS_OF', () => {
  let prisma: PrismaClient;
  let app: INestApplicationContext;

  beforeAll(() => {
    prisma = createTestPrisma();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    await ensureInitialRuleConfig(prisma);
    await seedAll(prisma);
    app = await createDemoContext();
  });

  afterEach(async () => {
    await app.close();
  });

  it('should reach G1 with the golden run shopping, on whatever day it is run', async () => {
    const runId = await runDemoGoal(app);

    const run = await prisma.agentRun.findUniqueOrThrow({
      where: { id: runId },
      include: { approvals: true },
    });
    expect(run).toMatchObject({ status: 'WAITING_APPROVAL', mode: 'MANUAL' });
    expect(run.approvals).toHaveLength(1);
    expect(run.approvals[0]).toMatchObject({ gate: 'G1', status: 'PENDING' });

    const drafts = await prisma.purchaseOrder.findMany({ where: { status: 'DRAFT' } });
    expect({
      drafts: drafts.length,
      totalRupiah: drafts.reduce((sum, draft) => sum + draft.totalRupiah, 0n),
    }).toEqual(GOLDEN);
  });

  it('should send the RFQs and hear back on the demo day', async () => {
    const runId = await runDemoGoal(app);

    const dispatches = await prisma.rfqDispatch.findMany({ where: { agentRunId: runId } });
    expect(new Set(dispatches.map((row) => row.dispatchDate.toISOString().slice(0, 10)))).toEqual(
      new Set([DEMO_AS_OF]),
    );
    const answered = await prisma.quote.findMany({
      where: { agentRunId: runId, status: 'RECEIVED' },
    });
    expect(answered.length).toBeGreaterThan(0);
    for (const quote of answered) {
      expect(quote.receivedAt?.toISOString().slice(0, 10)).toBe(DEMO_AS_OF);
    }
  });

  it('should keep the run, the approval and the audit trail on the real clock', async () => {
    const before = Date.now();
    const runId = await runDemoGoal(app);
    const after = Date.now();
    const isReal = (at: Date): boolean => at.getTime() >= before && at.getTime() <= after;

    const run = await prisma.agentRun.findUniqueOrThrow({
      where: { id: runId },
      include: { approvals: true },
    });
    expect(isReal(run.startedAt)).toBe(true);
    const expiresAt = run.approvals[0]?.expiresAt.getTime() ?? 0;
    expect(isReal(new Date(expiresAt - TWELVE_HOURS_MS))).toBe(true);

    const events = await prisma.auditEvent.findMany({ orderBy: { seq: 'asc' } });
    expect(
      events.filter((event) => !isReal(event.occurredAt)).map((event) => event.action),
    ).toEqual([]);
    expect(await app.get(AuditService).verifyActive()).toMatchObject({ valid: true });
  });
});
