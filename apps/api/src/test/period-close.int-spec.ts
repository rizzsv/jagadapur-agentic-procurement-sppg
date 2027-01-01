/**
 * Closing a period over the HTTP API (T-51): refused while work is open, then
 * the chicken claimed, matched and paid, then signed at G5 and locked.
 *
 * Through the application's own wiring and three people's own sessions, with
 * `AGENT_MODE=manual`, so no model is called.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { VersioningType, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  G5ApprovalPayloadSchema,
  PeriodReportViewSchema,
  type PeriodReportView,
  type UserRole,
} from '@dapurjaga/shared';

import { AppModule } from '../app.module.js';
import { DomainExceptionFilter } from '../common/filters/domain-exception.filter.js';
import { parseEnv } from '../config/env.schema.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { resetDemo } from '../modules/demo/reset/reset-demo.js';
import {
  ACTIVE_PERIOD_SEQUENCE,
  PREVIOUS_PERIOD_SEQUENCE,
  seedAll,
  SHORTFALL_INVOICE_NUMBER,
  SHORTFALL_PO_NUMBER,
} from '../../prisma/seed/index.js';

import {
  createTestPrisma,
  ensureInitialRuleConfig,
  requireDatabaseUrl,
  resetDatabase,
} from './integration-db.js';

type Json = Record<string, unknown>;

const CLOSE_GOAL = 'Tutup periode 3';
const SEALED = ['COMPLETED', 'STOPPED', 'FAILED'];

async function startApp(): Promise<INestApplication> {
  const env = parseEnv({
    NODE_ENV: 'test',
    LOG_LEVEL: 'error',
    DATABASE_URL: requireDatabaseUrl(),
    WEB_ORIGINS: 'http://localhost:3000',
    DEMO_ENDPOINTS: 'true',
    DEMO_AS_OF: '2027-01-04',
    AGENT_MODE: 'manual',
    // The whole demo from one address is more runs than one visitor may start.
    AGENT_MAX_NEW_RUNS_PER_IP: '50',
    AGENT_MAX_NEW_RUNS: '50',
  });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] }).compile();
  const app = moduleRef.createNestApplication();
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalFilters(new DomainExceptionFilter());
  await app.listen(0, '127.0.0.1');
  return app;
}

describe('laporan periode dan kunci G5 (T-51)', () => {
  let prisma: PrismaClient;
  let app: INestApplication;
  const tokens = new Map<UserRole, string>();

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
    app = await startApp();
    for (const role of ['PENGAWAS_KEUANGAN', 'KEPALA_SPPG', 'MITRA'] as const) {
      const { body } = await call('/auth/demo-login', role, { role });
      tokens.set(role, body.accessToken as string);
    }
  });

  afterEach(async () => {
    await app.close();
  });

  async function call(path: string, role: UserRole, body?: Json) {
    const response = await fetch(`${await app.getUrl()}/api/v1${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        authorization: `Bearer ${tokens.get(role) ?? ''}`,
        'content-type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json()) as Json };
  }

  const start = (goal: string) => call('/agent-runs', 'PENGAWAS_KEUANGAN', { goal });

  /** Starts a run and waits until it needs a signature or is over. */
  async function run(goal: string): Promise<Json & { runId: string }> {
    const { status, body } = await start(goal);
    if (status >= 300) {
      throw new Error(`Run ditolak: ${JSON.stringify(body)}`);
    }
    const runId = body.runId as string;
    return { ...(await settled(runId, 'WAITING_APPROVAL')), runId };
  }

  async function settled(runId: string, ...also: string[]): Promise<Json> {
    const deadline = Date.now() + 15_000;
    for (;;) {
      const { body } = await call(`/agent-runs/${runId}`, 'PENGAWAS_KEUANGAN');
      if ([...SEALED, ...also].includes(body.status as string)) {
        return body;
      }
      if (Date.now() > deadline) {
        throw new Error(`Run ${runId} belum selesai: ${JSON.stringify(body)}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  async function decide(runId: string, role: UserRole, decision = 'APPROVE') {
    const { id, payloadHash } = await prisma.approval.findFirstOrThrow({ where: { runId } });
    return call(`/approvals/${id}/decision`, role, {
      decision,
      payloadHash,
      ...(decision === 'REJECT' ? { reason: 'Periksa lagi dulu.' } : {}),
    });
  }

  /** Opens the stream, which is what resumes a run, and reads to its last event. */
  async function follow(runId: string): Promise<Json> {
    const response = await fetch(`${await app.getUrl()}/api/v1/agent-runs/${runId}/stream`, {
      headers: { authorization: `Bearer ${tokens.get('PENGAWAS_KEUANGAN') ?? ''}` },
      signal: AbortSignal.timeout(15_000),
    });
    const last = (await response.text())
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .at(-1);
    return JSON.parse(last?.slice('data:'.length) ?? '{}') as Json;
  }

  /** Claim, match, pay: everything period 3 still has open in the seed. */
  async function settleChicken(): Promise<void> {
    const claiming = await run(`Tindak lanjuti barang kurang ${SHORTFALL_PO_NUMBER}`);
    expect((await decide(claiming.runId, 'KEPALA_SPPG')).status).toBe(201);
    expect(await follow(claiming.runId)).toMatchObject({ event: 'run.completed' });
    expect(await run(`Cocokkan tagihan ${SHORTFALL_INVOICE_NUMBER}`)).toMatchObject({
      status: 'COMPLETED',
    });
    const paying = await run(`Bayar tagihan ${SHORTFALL_INVOICE_NUMBER}`);
    expect((await decide(paying.runId, 'KEPALA_SPPG')).status).toBe(201);
    expect((await decide(paying.runId, 'MITRA')).status).toBe(201);
    expect(await follow(paying.runId)).toMatchObject({ event: 'run.completed' });
  }

  async function closePeriod(): Promise<string> {
    const { runId, status } = await run(CLOSE_GOAL);
    expect(status).toBe('WAITING_APPROVAL');
    expect((await decide(runId, 'KEPALA_SPPG')).status).toBe(201);
    expect(await follow(runId)).toMatchObject({ event: 'run.completed' });
    return runId;
  }

  const periodOf = (sequence: number) =>
    prisma.period.findFirstOrThrow({ where: { sequence, sppg: { users: { some: {} } } } });

  async function readReport(role: UserRole = 'MITRA'): Promise<PeriodReportView> {
    const { id } = await periodOf(PREVIOUS_PERIOD_SEQUENCE);
    const { status, body } = await call(`/reports/${id}`, role);
    expect(status).toBe(200);
    return PeriodReportViewSchema.parse(body);
  }

  const auditOf = (action: string) =>
    prisma.auditEvent.findMany({ where: { action }, orderBy: { seq: 'asc' } });

  const expectStillOpen = async () => {
    expect(await periodOf(PREVIOUS_PERIOD_SEQUENCE)).toMatchObject({
      status: 'ACTIVE',
      lockedAt: null,
      lockedById: null,
      carryOutRupiah: 0n,
    });
  };

  it('menolak G5 selama ada pekerjaan terbuka, lalu mengunci sesudah ayam dibayar', async () => {
    const draft = await readReport();
    expect(draft).toMatchObject({ lockedAt: null, lockedBy: null, realisasiRupiah: '700000' });
    expect(draft.openItems).toContainEqual(
      expect.objectContaining({ code: 'INVOICE_NOT_MATCHED', reference: SHORTFALL_INVOICE_NUMBER }),
    );

    const early = await run(CLOSE_GOAL);
    expect(early).toMatchObject({ status: 'STOPPED', errorCode: 'PERIOD_NOT_CLOSABLE' });
    expect(await follow(early.runId)).toMatchObject({
      event: 'run.stopped',
      reason: expect.stringContaining(SHORTFALL_INVOICE_NUMBER) as unknown,
    });
    expect(await prisma.approval.count()).toBe(0);
    await expectStillOpen();

    await settleChicken();
    const next = await periodOf(ACTIVE_PERIOD_SEQUENCE);
    const { runId, status } = await run(CLOSE_GOAL);
    expect(status).toBe('WAITING_APPROVAL');
    await expectStillOpen();

    const approval = await prisma.approval.findFirstOrThrow({ where: { runId } });
    const payload = G5ApprovalPayloadSchema.parse(approval.payload);
    expect(approval).toMatchObject({ gate: 'G5', status: 'PENDING' });
    expect(approval.summary).toContain('G5 · Kunci laporan periode 3: realisasi Rp4.380.000');
    expect(payload.report).toMatchObject({
      paguRupiah: '276000000',
      realisasiRupiah: '4380000',
      carryOutRupiah: '271620000',
      overspendRupiah: '0',
      claimedRupiah: '320000',
      openItems: [],
    });
    expect(payload.report.exceptions.map(({ kind }) => kind).sort()).toEqual([
      'G3_CLAIM',
      'RECEIPT_SHORT',
    ]);

    expect((await decide(runId, 'PENGAWAS_KEUANGAN')).status).toBe(403);
    expect((await decide(runId, 'MITRA')).status).toBe(403);
    await expectStillOpen();
    expect((await decide(runId, 'KEPALA_SPPG')).status).toBe(201);
    const done = await follow(runId);
    expect(done).toMatchObject({ event: 'run.completed' });
    expect(done.summary).toContain('Periode 3 terkunci: realisasi Rp4.380.000');

    const head = await prisma.user.findFirstOrThrow({ where: { role: 'KEPALA_SPPG' } });
    const locked = await periodOf(PREVIOUS_PERIOD_SEQUENCE);
    expect(locked).toMatchObject({
      status: 'LOCKED',
      lockedById: head.id,
      carryOutRupiah: 271_620_000n,
    });
    expect(locked.lockedAt).not.toBeNull();
    expect(await prisma.approval.findUnique({ where: { id: approval.id } })).toMatchObject({
      status: 'CONSUMED',
    });
    // The next period's carry-in is not this lock's business.
    expect(await periodOf(ACTIVE_PERIOD_SEQUENCE)).toEqual(next);

    const view = await readReport();
    expect(view).toEqual({
      ...payload.report,
      lockedAt: locked.lockedAt?.toISOString(),
      lockedBy: { name: head.name, role: 'KEPALA_SPPG' },
    });
    expect((await auditOf('PERIOD_REPORT_DRAFTED')).at(-1)?.data).toMatchObject({
      reportHash: view.reportHash,
      realisasiRupiah: '4380000',
    });
    expect(await auditOf('PERIOD_LOCKED')).toMatchObject([
      {
        runId,
        entityId: locked.id,
        data: {
          approvalId: approval.id,
          lockedById: head.id,
          carryOutRupiah: '271620000',
          reportHash: view.reportHash,
        },
      },
    ]);
    expect((await call('/audit/verify', 'KEPALA_SPPG')).body).toMatchObject({ valid: true });
    process.stdout.write(`PERIOD_REPORT_3${JSON.stringify(view, null, 2)}\n`);
  });

  it('sesudah terkunci menjawab 409, dan demo:reset membukanya lagi', async () => {
    await settleChicken();
    await closePeriod();
    const view = await readReport();
    const { id } = await prisma.invoice.findFirstOrThrow({
      where: { number: SHORTFALL_INVOICE_NUMBER },
    });
    const count = async () => [await prisma.invoice.count(), await prisma.agentRun.count()];
    const before = await count();

    for (const attempt of [
      () => call(`/invoices/${id}/match`, 'PENGAWAS_KEUANGAN', {}),
      () =>
        call('/invoices', 'PENGAWAS_KEUANGAN', {
          poNumber: SHORTFALL_PO_NUMBER,
          number: 'INV-TELAT-1',
          issuedAt: '2027-01-04T08:00:00+07:00',
          lines: [
            { ingredientCode: 'AYAM-KARKAS', quantity: '1', unit: 'KG', unitPriceRupiah: '40000' },
          ],
          amountRupiah: '40000',
        }),
      () => start(CLOSE_GOAL),
    ]) {
      expect(await attempt()).toMatchObject({
        status: 409,
        body: { error: { code: 'PERIOD_LOCKED' } },
      });
    }
    expect(await count()).toEqual(before);
    // A run may start, in the open period, and gets nowhere with this bill.
    expect(await run(`Bayar tagihan ${SHORTFALL_INVOICE_NUMBER}`)).toMatchObject({
      status: 'STOPPED',
    });
    // Nothing else left that has ended.
    expect(await start('Susun laporan periode')).toMatchObject({
      status: 422,
      body: { error: { code: 'PERIOD_NOT_CLOSABLE' } },
    });
    expect(await readReport()).toEqual(view);

    await resetDemo({ prisma, databaseUrl: requireDatabaseUrl(), mockState: null });
    await expectStillOpen();
    expect(await readReport()).toMatchObject({ lockedAt: null, realisasiRupiah: '700000' });
  });

  it('tidak mengunci kalau data berubah sesudah G5 disetujui', async () => {
    await settleChicken();
    const { runId } = await run(CLOSE_GOAL);
    expect((await decide(runId, 'KEPALA_SPPG')).status).toBe(201);
    await prisma.payment.updateMany({
      where: { invoice: { number: SHORTFALL_INVOICE_NUMBER } },
      data: { amountRupiah: 3_680_001n },
    });

    await follow(runId);

    expect(await settled(runId)).toMatchObject({
      status: 'STOPPED',
      errorCode: 'PERIOD_NOT_LOCKED',
    });
    expect(
      await prisma.agentStep.findMany({ where: { agentRunId: runId, toolName: 'lock_period' } }),
    ).toMatchObject([{ errorCode: 'APPROVAL_HASH_MISMATCH' }]);
    await expectStillOpen();
    expect(await auditOf('PERIOD_LOCKED')).toEqual([]);
  });

  it('membiarkan periode terbuka kalau G5 ditolak', async () => {
    await settleChicken();
    const { runId } = await run(CLOSE_GOAL);
    expect((await decide(runId, 'KEPALA_SPPG', 'REJECT')).status).toBe(201);
    await follow(runId);

    expect(await settled(runId)).toMatchObject({
      status: 'STOPPED',
      errorCode: 'APPROVAL_REJECTED',
    });
    await expectStillOpen();
  });

  it('memilih periode dari goal di server, dan berhenti kalau belum berakhir', async () => {
    const early = await run('Kunci laporan periode 4');
    expect(early).toMatchObject({
      status: 'STOPPED',
      errorCode: 'PERIOD_NOT_CLOSABLE',
      periodId: (await periodOf(ACTIVE_PERIOD_SEQUENCE)).id,
    });
    expect(await start('Tutup periode 99')).toMatchObject({
      status: 404,
      body: { error: { code: 'PERIOD_NOT_FOUND' } },
    });
    const previous = await periodOf(PREVIOUS_PERIOD_SEQUENCE);
    expect(await run('Susun laporan periode')).toMatchObject({ periodId: previous.id });
  });

  it('menyembunyikan laporan periode SPPG lain', async () => {
    const other = await prisma.sppg.create({
      data: { code: 'SPPG-LAIN', name: 'Lain', district: 'X', province: 'Y', priceZone: 1 },
    });
    const { id } = await periodOf(PREVIOUS_PERIOD_SEQUENCE);
    await prisma.period.update({ where: { id }, data: { sppgId: other.id } });

    expect((await call(`/reports/${id}`, 'KEPALA_SPPG')).status).toBe(404);
    expect((await call('/reports/tidak-ada', 'KEPALA_SPPG')).status).toBe(404);
    expect((await start(CLOSE_GOAL)).status).toBe(404);
  });

  it('memakai periode 4 untuk run baru walau periode 3 belum dikunci', async () => {
    const { body } = await start('Siapkan belanja untuk 2027-01-04.');
    const { periodId } = await settled(body.runId as string, 'WAITING_APPROVAL');

    expect(periodId).toBe((await periodOf(ACTIVE_PERIOD_SEQUENCE)).id);
  });
});
