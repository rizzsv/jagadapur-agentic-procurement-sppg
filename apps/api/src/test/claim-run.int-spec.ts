/**
 * A claim run through the application's own wiring and its HTTP API (T-49).
 *
 * The same `runId` from the request for G3, through the Kepala SPPG's own
 * session, over a restart of the API, to the supplier portal's answer.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { VersioningType, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { UserRole } from '@dapurjaga/shared';

import { AppModule } from '../app.module.js';
import { DomainExceptionFilter } from '../common/filters/domain-exception.filter.js';
import { parseEnv } from '../config/env.schema.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { SUPPLIER_PORTAL_PORT, type SupplierPortalPort } from '../modules/mock/domain/ports.js';
import {
  seedAll,
  SHORTFALL_INVOICE_NUMBER,
  SHORTFALL_PO_NUMBER,
  SHORTFALL_RECEIPT_ID,
} from '../../prisma/seed/index.js';

import {
  createTestPrisma,
  ensureInitialRuleConfig,
  requireDatabaseUrl,
  resetDatabase,
} from './integration-db.js';

const GOAL = `Tindak lanjuti barang kurang ${SHORTFALL_PO_NUMBER}`;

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

describe('run klaim lewat API (T-49)', () => {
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

  /** Starts the run and waits until it asks for G3. */
  async function openGate(): Promise<{ runId: string; approvalId: string }> {
    const { body } = await call('/agent-runs', 'PENGAWAS_KEUANGAN', { goal: GOAL });
    const runId = body.runId as string;
    const deadline = Date.now() + 15_000;
    for (;;) {
      const { body: run } = await call(`/agent-runs/${runId}`, 'PENGAWAS_KEUANGAN');
      if (run.status === 'WAITING_APPROVAL') {
        expect(run).toMatchObject({ phase: 'SETTLE' });
        const { id } = await prisma.approval.findFirstOrThrow({ where: { runId } });
        return { runId, approvalId: id };
      }
      if (Date.now() > deadline) {
        throw new Error(`Run ${runId} masih ${String(run.status)}: ${JSON.stringify(run)}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  async function sign(approvalId: string, role: UserRole, decision = 'APPROVE') {
    const { body: card } = await call(`/approvals/${approvalId}`, role);
    return call(`/approvals/${approvalId}/decision`, role, {
      decision,
      payloadHash: card.payloadHash,
      ...(decision === 'REJECT' ? { reason: 'Timbang ulang dulu.' } : {}),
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

  it('membawa satu run dari G3 sampai portal menerima, melewati restart', async () => {
    const { runId, approvalId } = await openGate();

    expect((await call(`/approvals/${approvalId}`, 'KEPALA_SPPG')).body).toMatchObject({
      status: 'PENDING',
      summary: 'G3 · Potong tagihan SUP-PROTEIN-11 Rp320.000, daging ayam ras karkas kurang 8 kg',
      payload: { totalClaimRupiah: '320000', claim: null },
    });
    expect((await sign(approvalId, 'KEPALA_SPPG')).body).toMatchObject({
      status: 'APPROVED',
      runStatus: 'RESUMABLE',
    });
    expect(await prisma.supplierClaim.count()).toBe(0);

    await app.close();
    app = await startApp();
    let received = 0;
    const portal = app.get<SupplierPortalPort>(SUPPLIER_PORTAL_PORT, { strict: false });
    const take = portal.receiveClaim.bind(portal);
    portal.receiveClaim = (request) => {
      received += 1;
      return take(request);
    };
    const ended = await follow(runId);

    expect(ended).toMatchObject({ event: 'run.completed', runId, phase: 'SETTLE' });
    expect(ended.summary).toContain(
      `Klaim ${SHORTFALL_PO_NUMBER}: potong tagihan Rp320.000 diterima portal pemasok`,
    );
    expect(received).toBe(1);
    expect(await prisma.supplierClaim.findMany()).toMatchObject([
      { status: 'SENT', approvalId, goodsReceiptId: SHORTFALL_RECEIPT_ID, agentRunId: runId },
    ]);
    expect((await call(`/approvals/${approvalId}`, 'KEPALA_SPPG')).body).toMatchObject({
      status: 'CONSUMED',
      consumedByTool: 'propose_return',
      payload: { claim: { status: 'SENT' } },
    });
    // This task leaves the bill itself alone; matching it is T-50.
    expect(
      await prisma.invoice.findFirst({ where: { number: SHORTFALL_INVOICE_NUMBER } }),
    ).toMatchObject({ status: 'RECEIVED' });
    expect((await call('/audit/verify', 'KEPALA_SPPG')).body).toMatchObject({ valid: true });
  });

  it('menolak pembuat run dan Mitra dengan 403', async () => {
    const { approvalId } = await openGate();

    const own = await sign(approvalId, 'PENGAWAS_KEUANGAN');
    expect(own.status).toBe(403);
    expect(JSON.stringify(own.body)).toContain('SELF_APPROVAL_FORBIDDEN');
    const partner = await sign(approvalId, 'MITRA');
    expect(partner.status).toBe(403);
    expect(JSON.stringify(partner.body)).toContain('APPROVAL_ROLE_FORBIDDEN');
    expect(await prisma.approval.findUnique({ where: { id: approvalId } })).toMatchObject({
      status: 'PENDING',
    });
  });

  it('menutup run dengan alasan penolak, tanpa klaim dan tanpa mengusulkan ulang', async () => {
    const { runId, approvalId } = await openGate();
    await sign(approvalId, 'KEPALA_SPPG', 'REJECT');

    const ended = await follow(runId);

    expect(ended).toMatchObject({ event: 'run.stopped', reasonCode: 'APPROVAL_REJECTED' });
    expect(ended.reason).toContain('Timbang ulang dulu.');
    expect(await prisma.agentRun.findUnique({ where: { id: runId } })).toMatchObject({
      status: 'STOPPED',
      stoppedReason: ended.reason,
    });
    expect(await prisma.approval.count()).toBe(1);
    expect(await prisma.supplierClaim.count()).toBe(0);
    expect(await prisma.outboxMessage.count()).toBe(0);
    // Free text from a person stays out of what is hashed.
    const trail = await prisma.auditEvent.findMany({ select: { data: true } });
    expect(JSON.stringify(trail)).not.toContain('Timbang ulang');
  });

  it('tidak mengirim klaim kalau penerimaan berubah sesudah disetujui', async () => {
    const { runId, approvalId } = await openGate();
    await sign(approvalId, 'KEPALA_SPPG');
    const receipt = await prisma.goodsReceipt.findUniqueOrThrow({
      where: { id: SHORTFALL_RECEIPT_ID },
    });
    const [line] = receipt.lines as object[];
    await prisma.goodsReceipt.update({
      where: { id: SHORTFALL_RECEIPT_ID },
      data: { lines: [{ ...line, receivedQuantity: '90.000' }] },
    });

    const ended = await follow(runId);

    expect(ended).toMatchObject({ event: 'run.stopped', reasonCode: 'CLAIM_NOT_QUEUED' });
    expect(ended.reason).toContain('APPROVAL_HASH_MISMATCH');
    expect(await prisma.supplierClaim.count()).toBe(0);
    expect(await prisma.outboxMessage.count()).toBe(0);
  });

  it.each([
    [
      'tanpa nomor PO',
      'Tindak lanjuti barang kurang dari pemasok',
      'Tindak lanjuti barang kurang PO-…',
    ],
    [
      'klaim dan bayar sekaligus',
      `Klaim ${SHORTFALL_PO_NUMBER} dan bayar tagihan ${SHORTFALL_INVOICE_NUMBER}`,
      'Pisahkan',
    ],
  ])('menolak sebelum run dibuat: %s', async (_name, goal, message) => {
    const refused = await call('/agent-runs', 'PENGAWAS_KEUANGAN', { goal });

    expect(refused.status).toBe(400);
    expect(JSON.stringify(refused.body)).toContain(message);
    expect(await prisma.agentRun.count()).toBe(0);
  });
});
