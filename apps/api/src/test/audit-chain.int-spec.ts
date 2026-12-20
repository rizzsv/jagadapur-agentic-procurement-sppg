import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';

import type { PrismaClient } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { AuditService } from '../modules/audit/application/audit.service.js';
import type { AuditRecordInput } from '../modules/audit/domain/event.js';
import { realAudit } from '../modules/audit/test-doubles.js';

import {
  createTestPrisma,
  ensureInitialRuleConfig,
  resetDatabase,
  seedFixture,
} from './integration-db.js';

/**
 * The trail against a real Postgres (T-34).
 *
 * Four things a fake cannot prove, and all four are the point of the task:
 *
 *  - the append-only **trigger** actually refuses an UPDATE and a DELETE, from
 *    SQL, not through the repository;
 *  - the advisory lock actually serialises concurrent writers, so twenty
 *    parallel records produce 1..20 with no gap and no duplicate;
 *  - an event written inside a transaction that then fails is rolled back with
 *    it, so there is no orphan event claiming something happened;
 *  - a row edited behind the trigger's back is found by `verifyActive`, at the
 *    right sequence number. That last one is the demo the judges get to run.
 */

const NOW = new Date('2027-01-04T03:00:00.000Z');

describe('rantai AuditEvent di atas Postgres', () => {
  let prisma: PrismaClient;
  let audit: AuditService;
  let sppgId: string;
  let periodId: string;

  beforeAll(() => {
    prisma = createTestPrisma();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
    await ensureInitialRuleConfig(prisma);
    const fixture = await seedFixture(prisma);
    sppgId = fixture.sppgId;
    periodId = fixture.periodId;
    audit = realAudit(prisma as unknown as PrismaService, () => NOW);
  });

  function event(index: number): AuditRecordInput {
    return {
      sppgId,
      occurredAt: new Date(NOW.getTime() + index * 1_000),
      actorType: 'AGENT',
      actorId: null,
      actorRole: null,
      action: 'AGENT_TOOL_CALLED',
      entityType: 'Period',
      entityId: periodId,
      runId: null,
      stepId: null,
      beforeHash: null,
      afterHash: null,
      data: { tool: 'get_menu_plan', status: 'OK', durationMs: index },
    };
  }

  /**
   * Runs the statement and gives back what Postgres said, or null on success.
   *
   * The message rather than the SQLSTATE: a trigger's own text is what tells a
   * developer at a psql prompt why they were refused, and that text is part of
   * what this migration promises (SECURITY.md).
   */
  async function refusalFor(sql: string): Promise<string> {
    try {
      await prisma.$executeRawUnsafe(sql);
      return 'TIDAK DITOLAK';
    } catch (error) {
      return error instanceof Error ? error.message : JSON.stringify(error);
    }
  }

  // --- append-only -------------------------------------------------------

  it('menolak UPDATE langsung ke tabel AuditEvent', async () => {
    await audit.recordAlone(event(1));

    const refusal = await refusalFor(`UPDATE "AuditEvent" SET "action" = 'PALSU'`);

    expect(refusal).toContain('append-only');
    const row = await prisma.auditEvent.findFirstOrThrow({ select: { action: true } });
    expect(row.action).toBe('AGENT_TOOL_CALLED');
  });

  it('menolak DELETE langsung ke tabel AuditEvent', async () => {
    await audit.recordAlone(event(1));

    const refusal = await refusalFor(`DELETE FROM "AuditEvent"`);

    expect(refusal).toContain('append-only');
    expect(await prisma.auditEvent.count()).toBe(1);
  });

  // --- the race ----------------------------------------------------------

  it('menghasilkan seq 1..20 tanpa celah dan tanpa duplikat dari 20 penulisan paralel', async () => {
    const written = await Promise.all(
      Array.from({ length: 20 }, async (_value, index) => audit.recordAlone(event(index + 1))),
    );

    const rows = await prisma.auditEvent.findMany({
      where: { sppgId },
      orderBy: { seq: 'asc' },
      select: { seq: true },
    });

    expect(rows.map((row) => row.seq)).toEqual(Array.from({ length: 20 }, (_v, i) => i + 1));
    expect(new Set(written.map((result) => result.seq)).size).toBe(20);

    const verification = await audit.verifyActive();
    expect(verification.valid).toBe(true);
    expect(verification.eventCount).toBe(20);
    expect(verification.lastSeq).toBe(20);
  });

  // --- atomicity ---------------------------------------------------------

  it('membatalkan event ketika write di transaksi yang sama gagal', async () => {
    const failure = prisma.$transaction(async (tx) => {
      await audit.record(tx, event(1));
      // The write the event describes, failing the way a real one would: a
      // period that does not exist.
      await tx.purchaseOrder.create({
        data: {
          periodId: 'periode-yang-tidak-ada',
          supplierId: 'pemasok-yang-tidak-ada',
          number: 'PO-GAGAL-1',
          status: 'DRAFT',
          lines: [],
          subtotalRupiah: 0n,
          totalRupiah: 0n,
        },
      });
    });

    await expect(failure).rejects.toThrow();
    expect(await prisma.auditEvent.count()).toBe(0);
  });

  it('melanjutkan rantai dari nomor yang sama setelah transaksi gagal', async () => {
    await audit.recordAlone(event(1));
    await prisma
      .$transaction(async (tx) => {
        await audit.record(tx, event(2));
        throw new Error('write gagal');
      })
      .catch(() => undefined);

    const next = await audit.recordAlone(event(3));

    expect(next.seq).toBe(2);
    expect((await audit.verifyActive()).valid).toBe(true);
  });

  // --- the tamper demo ---------------------------------------------------

  it('mengembalikan valid:false dan brokenAtSeq yang benar setelah satu baris diubah', async () => {
    for (let index = 1; index <= 5; index += 1) {
      await audit.recordAlone(event(index));
    }
    expect((await audit.verifyActive()).valid).toBe(true);

    // The trigger is switched off for exactly the length of the edit. That is
    // what someone with database access would have to do, and the point of the
    // test is that doing it does not help: the hash still says so.
    await prisma.$executeRawUnsafe(
      'ALTER TABLE "AuditEvent" DISABLE TRIGGER "AuditEvent_append_only"',
    );
    await prisma.$executeRawUnsafe(
      `UPDATE "AuditEvent" SET "data" = '{"tool":"get_menu_plan","status":"GAGAL","durationMs":3}'::jsonb WHERE "seq" = 3`,
    );
    await prisma.$executeRawUnsafe(
      'ALTER TABLE "AuditEvent" ENABLE TRIGGER "AuditEvent_append_only"',
    );

    const verification = await audit.verifyActive();

    expect(verification.valid).toBe(false);
    expect(verification.brokenAtSeq).toBe(3);
    expect(verification.lastSeq).toBe(2);
    expect(verification.reason).toContain('sudah diubah');
  });

  it('mengembalikan valid:false ketika satu baris dihapus di belakang trigger', async () => {
    for (let index = 1; index <= 4; index += 1) {
      await audit.recordAlone(event(index));
    }

    await prisma.$executeRawUnsafe(
      'ALTER TABLE "AuditEvent" DISABLE TRIGGER "AuditEvent_append_only"',
    );
    await prisma.$executeRawUnsafe('DELETE FROM "AuditEvent" WHERE "seq" = 2');
    await prisma.$executeRawUnsafe(
      'ALTER TABLE "AuditEvent" ENABLE TRIGGER "AuditEvent_append_only"',
    );

    const verification = await audit.verifyActive();

    expect(verification.valid).toBe(false);
    expect(verification.brokenAtSeq).toBe(2);
    expect(verification.eventCount).toBe(3);
  });

  // --- AgentStep ---------------------------------------------------------

  it('menolak UPDATE dan DELETE langsung ke tabel AgentStep', async () => {
    const user = await prisma.user.create({
      data: {
        sppgId,
        name: 'Penguji',
        email: 'penguji@contoh.test',
        role: 'PENGAWAS_KEUANGAN',
      },
      select: { id: true },
    });
    const run = await prisma.agentRun.create({
      data: {
        periodId,
        createdById: user.id,
        goal: 'Uji trigger',
        promptVersion: 'v1',
        model: 'scripted',
        ruleConfigVersion: 1,
      },
      select: { id: true },
    });
    await prisma.agentStep.create({
      data: { agentRunId: run.id, sequence: 0, type: 'PLAN' },
    });

    expect(await refusalFor(`UPDATE "AgentStep" SET "isError" = true`)).toContain('append-only');
    expect(await refusalFor(`DELETE FROM "AgentStep"`)).toContain('append-only');
  });
});
