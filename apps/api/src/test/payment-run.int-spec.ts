/**
 * A payment run through the application's own wiring and its HTTP API (T-43).
 *
 * The same `runId` from the request for G4, through two people signing in with
 * their own sessions, over a restart of the API, to the payment rail's answer.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { VersioningType, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { UserRole } from '@dapurjaga/shared';

import { AppModule } from '../app.module.js';
import { DomainExceptionFilter } from '../common/filters/domain-exception.filter.js';
import { parseEnv } from '../config/env.schema.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { PAYABLE_INVOICES, seedAll } from '../../prisma/seed/index.js';

import {
  createTestPrisma,
  ensureInitialRuleConfig,
  requireDatabaseUrl,
  resetDatabase,
} from './integration-db.js';

const { matching, changedAccount, refusedByRail } = PAYABLE_INVOICES;

async function startApp(): Promise<INestApplication> {
  const env = parseEnv({
    NODE_ENV: 'test',
    LOG_LEVEL: 'error',
    DATABASE_URL: requireDatabaseUrl(),
    WEB_ORIGINS: 'http://localhost:3000',
    DEMO_ENDPOINTS: 'true',
    DEMO_AS_OF: '2027-01-04',
    AGENT_MODE: 'manual',
  });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] }).compile();
  const app = moduleRef.createNestApplication();
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalFilters(new DomainExceptionFilter());
  await app.listen(0, '127.0.0.1');
  return app;
}

type Json = Record<string, unknown>;

describe('run pembayaran lewat API (T-43)', () => {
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
    const url = await app.getUrl();
    const response = await fetch(`${url}/api/v1${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        authorization: `Bearer ${tokens.get(role) ?? ''}`,
        'content-type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json()) as Json };
  }

  async function startRun(goal: string): Promise<string> {
    const { body } = await call('/agent-runs', 'PENGAWAS_KEUANGAN', { goal });
    return body.runId as string;
  }

  async function runUntil(runId: string, ...statuses: string[]): Promise<Json> {
    const deadline = Date.now() + 15_000;
    for (;;) {
      const { body } = await call(`/agent-runs/${runId}`, 'PENGAWAS_KEUANGAN');
      if (statuses.includes(body.status as string)) {
        return body;
      }
      if (Date.now() > deadline) {
        throw new Error(`Run ${runId} masih ${String(body.status)}: ${JSON.stringify(body)}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  async function sign(approvalId: string, role: UserRole, decision = 'APPROVE') {
    const { body: card } = await call(`/approvals/${approvalId}`, role);
    return call(`/approvals/${approvalId}/decision`, role, {
      decision,
      payloadHash: card.payloadHash,
      ...(decision === 'REJECT' ? { reason: 'Cek dulu notanya.' } : {}),
    });
  }

  /** Opens the stream, which is what resumes a run, and reads to its last event. */
  async function follow(runId: string): Promise<Json> {
    const response = await fetch(`${await app.getUrl()}/api/v1/agent-runs/${runId}/stream`, {
      headers: { authorization: `Bearer ${tokens.get('PENGAWAS_KEUANGAN') ?? ''}` },
      signal: AbortSignal.timeout(15_000),
    });
    const text = await response.text();
    const last = text
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .at(-1);
    return JSON.parse(last?.slice('data:'.length) ?? '{}') as Json;
  }

  async function approvalOf(runId: string): Promise<string> {
    return (await prisma.approval.findFirstOrThrow({ where: { runId } })).id;
  }

  const paymentOf = (number: string) =>
    prisma.payment.findFirst({ where: { invoice: { number } }, include: { invoice: true } });

  it('membawa satu run dari G4 sampai simulator menerima, melewati restart', async () => {
    const runId = await startRun(`Bayar tagihan ${matching.number}.`);
    expect(await runUntil(runId, 'WAITING_APPROVAL')).toMatchObject({ phase: 'SETTLE' });
    const approvalId = await approvalOf(runId);

    expect((await sign(approvalId, 'KEPALA_SPPG')).body).toMatchObject({
      status: 'PENDING',
      awaitingRoles: ['MITRA'],
      runStatus: 'WAITING_APPROVAL',
    });
    expect(await paymentOf(matching.number)).toBeNull();
    expect(await prisma.outboxMessage.count()).toBe(0);

    expect((await sign(approvalId, 'MITRA')).body).toMatchObject({
      status: 'APPROVED',
      runStatus: 'RESUMABLE',
    });
    expect(await paymentOf(matching.number)).toBeNull();

    await app.close();
    app = await startApp();
    const ended = await follow(runId);

    expect(ended).toMatchObject({ event: 'run.completed', runId, phase: 'SETTLE' });
    expect(ended.summary).toContain(`${matching.number}: diterima simulator pembayaran`);
    expect(await paymentOf(matching.number)).toMatchObject({
      status: 'SENT',
      invoice: { status: 'PAID' },
    });
    const { body: card } = await call(`/approvals/${approvalId}`, 'MITRA');
    expect(card).toMatchObject({ status: 'CONSUMED', consumedByTool: 'schedule_payment' });
    expect(JSON.stringify(card)).not.toContain('bankAccountHash');
    // The model was never told an account either.
    const suppliers = await prisma.supplier.findMany({ select: { bankAccountHash: true } });
    const steps = JSON.stringify(await prisma.agentStep.findMany({ where: { agentRunId: runId } }));
    expect(suppliers.filter(({ bankAccountHash }) => steps.includes(bankAccountHash))).toEqual([]);
  });

  it('berhenti dan menyebut tagihannya kalau rekening pemasok berubah', async () => {
    const runId = await startRun(`Bayar tagihan ${changedAccount.number}.`);
    const run = await runUntil(runId, 'STOPPED', 'WAITING_APPROVAL');

    expect(run).toMatchObject({ status: 'STOPPED', errorCode: 'BANK_ACCOUNT_CHANGED' });
    expect(run.stoppedReason).toContain(changedAccount.number);
    expect(await prisma.approval.count()).toBe(0);
    expect(await prisma.outboxMessage.count()).toBe(0);
    expect(await paymentOf(changedAccount.number)).toBeNull();
  });

  it('berhenti kalau rekening berubah sesudah kedua tanda tangan', async () => {
    const runId = await startRun(`Bayar tagihan ${matching.number}.`);
    await runUntil(runId, 'WAITING_APPROVAL');
    const approvalId = await approvalOf(runId);
    await sign(approvalId, 'KEPALA_SPPG');
    await sign(approvalId, 'MITRA');
    await prisma.supplier.update({
      where: { code: matching.supplierCode },
      data: { bankAccountHash: 'hash-rekening-baru', bankAccountUpdatedAt: new Date() },
    });

    expect(await follow(runId)).toMatchObject({
      event: 'run.stopped',
      reasonCode: 'BANK_ACCOUNT_CHANGED',
    });
    expect(await prisma.outboxMessage.count()).toBe(0);
    expect(await paymentOf(matching.number)).toBeNull();
  });

  it('melaporkan kegagalan simulator di ringkasan, bukan pembayaran berhasil', async () => {
    const runId = await startRun(`Bayar tagihan ${refusedByRail.number}.`);
    await runUntil(runId, 'WAITING_APPROVAL');
    const approvalId = await approvalOf(runId);
    await sign(approvalId, 'MITRA');
    await sign(approvalId, 'KEPALA_SPPG');

    const ended = await follow(runId);

    expect(ended.summary).toContain(
      `${refusedByRail.number}: GAGAL. Transfer ditolak oleh bank penerima`,
    );
    expect(await paymentOf(refusedByRail.number)).toMatchObject({
      status: 'FAILED',
      invoice: { status: 'MATCHED' },
    });
  });

  it('menutup run kalau G4 ditolak, tanpa mengajukan ulang', async () => {
    const runId = await startRun(`Bayar tagihan ${matching.number}.`);
    await runUntil(runId, 'WAITING_APPROVAL');
    const approvalId = await approvalOf(runId);
    await sign(approvalId, 'KEPALA_SPPG');
    expect((await sign(approvalId, 'MITRA', 'REJECT')).body).toMatchObject({ status: 'REJECTED' });

    expect(await follow(runId)).toMatchObject({
      event: 'run.stopped',
      reasonCode: 'APPROVAL_REJECTED',
    });
    expect(await prisma.approval.count()).toBe(1);
    expect(await prisma.outboxMessage.count()).toBe(0);
  });

  it('meminta nomor tagihan kalau tujuannya tidak menyebut satu pun', async () => {
    const refused = await call('/agent-runs', 'PENGAWAS_KEUANGAN', {
      goal: 'Bayar semua tagihan pemasok.',
    });
    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).toContain('nomor tagihan');
    expect(await prisma.agentRun.count()).toBe(0);
  });
});
