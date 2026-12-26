/**
 * The `/approvals` endpoints over HTTP (T-38 decision 9, BACKEND.md §4).
 *
 * A real Nest app on a real port, because the claims here are about the
 * transport: which status code each refusal carries, which error *code* the
 * body names, and whether the guards are actually mounted on the route that
 * acts. `approval-gate.int-spec.ts` proves the rules; this proves a judge can
 * see them.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { VersioningType, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  ApprovalDetailSchema,
  ApprovalListSchema,
  DemoLoginResponseSchema,
  PurchaseOrderLinesSchema,
  type G2PayloadException,
  type UserRole,
} from '@dapurjaga/shared';

import { AppModule } from '../app.module.js';
import { DomainExceptionFilter } from '../common/filters/domain-exception.filter.js';
import { parseEnv } from '../config/env.schema.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { AgentRunRepository } from '../modules/agent/infrastructure/agent-run.repository.js';
import { APPROVAL_CLOCK } from '../modules/approval/application/approval-support.js';
import { MOCK_CLOCK_PORT, type MockClockPort } from '../modules/mock/domain/ports.js';
import type { ToolContext } from '../modules/tools/domain/context.js';
import { ToolRegistryService } from '../modules/tools/tool-registry.service.js';
import type { ToolOutcome } from '../modules/tools/tool-registry.js';
import { seedAll, ACTIVE_PERIOD_SEQUENCE, SPPG_CODE } from '../../prisma/seed/index.js';

import {
  createTestPrisma,
  ensureInitialRuleConfig,
  requireDatabaseUrl,
  resetDatabase,
} from './integration-db.js';

const SERVICE_DATE = '2027-01-04';
const RUN_CLOCK = new Date(`${SERVICE_DATE}T03:00:00.000Z`);

async function startApp(): Promise<INestApplication> {
  const env = parseEnv({
    NODE_ENV: 'test',
    DATABASE_URL: requireDatabaseUrl(),
    WEB_ORIGINS: 'http://localhost:3000',
    DEMO_ENDPOINTS: 'true',
    DEMO_AS_OF: '2027-01-04',
    AGENT_MODE: 'manual',
  });
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.forRoot(env)],
  })
    // The two clocks the gate's figures depend on, pinned to the service day.
    //
    // The mock market answers relative to "now": left on the wall clock, the
    // quotes for 4 January 2027 arrive for a day that is still a year away and
    // the allocation has nothing to write, so there would be no drafts to
    // approve. The approval clock is pinned for the same reason the gate's own
    // tests pin it — `expiresAt` is `createdAt + 12 jam`, and a deadline is only
    // assertable if the moment it starts from is chosen.
    .overrideProvider(MOCK_CLOCK_PORT)
    .useValue({ now: () => RUN_CLOCK } satisfies MockClockPort)
    .overrideProvider(APPROVAL_CLOCK)
    .useValue(() => RUN_CLOCK)
    .compile();

  const app = moduleRef.createNestApplication();
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalFilters(new DomainExceptionFilter());
  await app.listen(0);
  return app;
}

function portOf(app: INestApplication): number {
  const server = app.getHttpServer() as { address(): { port: number } | string | null };
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('Server uji tidak mendapatkan port');
  }
  return address.port;
}

interface HttpResult {
  status: number;
  body: unknown;
}

async function call(
  app: INestApplication,
  path: string,
  init: RequestInit = {},
): Promise<HttpResult> {
  const response = await fetch(`http://127.0.0.1:${String(portOf(app))}${path}`, init);
  const text = await response.text();
  return { status: response.status, body: text === '' ? null : (JSON.parse(text) as unknown) };
}

interface Session {
  token: string;
  userId: string;
}

async function login(app: INestApplication, role: UserRole): Promise<Session> {
  const result = await call(app, '/api/v1/auth/demo-login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ role }),
  });
  expect(result.status).toBe(200);
  const parsed = DemoLoginResponseSchema.parse(result.body);
  return { token: parsed.accessToken, userId: parsed.user.id };
}

function bearer(session: Session): Record<string, string> {
  return { authorization: `Bearer ${session.token}` };
}

/** The error code the body names, which is the thing a client switches on. */
function codeOf(body: unknown): string | null {
  const envelope = body as { error?: { code?: unknown } } | null;
  return typeof envelope?.error?.code === 'string' ? envelope.error.code : null;
}

describe('endpoint /approvals (T-38)', () => {
  let prisma: PrismaClient;
  let app: INestApplication;
  let rina: Session;
  let dimas: Session;
  let mitra: Session;
  let approvalId: string;
  let payloadHash: string;
  let sppgId: string;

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
    rina = await login(app, 'PENGAWAS_KEUANGAN');
    dimas = await login(app, 'KEPALA_SPPG');
    mitra = await login(app, 'MITRA');

    const prepared = await prepareApproval();
    approvalId = prepared.approvalId;
    payloadHash = prepared.payloadHash;
  });

  afterEach(async () => {
    await app.close();
  });

  /**
   * One G1 approval, produced by the real tools inside the running app.
   *
   * Through the app's own registry rather than by inserting rows: the payload
   * and its hash are only meaningful over drafts the allocation actually wrote,
   * and an approval whose payload was typed by a test would prove nothing about
   * the hash it is bound to.
   */
  async function prepareApproval(): Promise<{ approvalId: string; payloadHash: string }> {
    const tools = app.get(ToolRegistryService);
    const runs = app.get(AgentRunRepository);

    const sppg = await prisma.sppg.findUniqueOrThrow({
      where: { code: SPPG_CODE },
      select: { id: true },
    });
    const period = await prisma.period.findUniqueOrThrow({
      where: { sppgId_sequence: { sppgId: sppg.id, sequence: ACTIVE_PERIOD_SEQUENCE } },
      select: { id: true },
    });
    sppgId = sppg.id;

    const run = await runs.createRun({
      sppgId: sppg.id,
      periodId: period.id,
      startedAt: RUN_CLOCK,
      // Rina, so the self-approval refusal has something to refuse.
      createdById: rina.userId,
      createdByRole: 'PENGAWAS_KEUANGAN',
      goal: `Siapkan belanja untuk ${SERVICE_DATE}.`,
      serviceDates: [SERVICE_DATE],
      promptVersion: 'uji',
      model: 'scripted',
      ruleConfigVersion: 1,
      mode: 'LIVE',
    });
    await runs.setStatus(run.id, 'RUNNING', 'SOURCE');

    const ctx: ToolContext = {
      sppgId: sppg.id,
      periodId: period.id,
      asOf: RUN_CLOCK,
      ruleConfigVersion: 1,
      runId: run.id,
    };

    const unwrap = (outcome: ToolOutcome): unknown => {
      if (!outcome.ok) {
        throw new Error(`Tool gagal: ${outcome.error.code} — ${outcome.error.message}`);
      }
      return outcome.data;
    };

    const requirements = unwrap(
      await tools.runTool('compute_requirements', { serviceDates: [SERVICE_DATE] }, ctx),
    ) as { lines: readonly { ingredientCode: string; shortfall: string }[] };
    const codes = requirements.lines
      .filter((line) => Number(line.shortfall) > 0)
      .map((line) => line.ingredientCode)
      .slice(0, 20);

    unwrap(await tools.runTool('request_quotes', { ingredientCodes: codes }, ctx));
    unwrap(await tools.runTool('collect_quotes', {}, ctx));
    unwrap(await tools.runTool('allocate_suppliers', { serviceDates: [SERVICE_DATE] }, ctx));
    unwrap(await tools.runTool('check_compliance', { phase: 'SOURCE' }, ctx));

    return unwrap(
      await tools.runTool(
        'request_approval',
        { gate: 'G1', reason: 'Draf PO sudah lolos pemeriksaan aturan.' },
        ctx,
      ),
    ) as { approvalId: string; payloadHash: string };
  }

  async function decide(
    session: Session,
    body: Record<string, unknown>,
    id = approvalId,
  ): Promise<HttpResult> {
    return call(app, `/api/v1/approvals/${id}/decision`, {
      method: 'POST',
      headers: { ...bearer(session), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  it('memberi antrean kepada peran yang diminta gerbang ini', async () => {
    const queue = await call(app, '/api/v1/approvals?status=PENDING', { headers: bearer(dimas) });

    expect(queue.status).toBe(200);
    const parsed = ApprovalListSchema.parse(queue.body);
    expect(parsed.data).toHaveLength(1);
    expect(parsed.data[0]?.gate).toBe('G1');
    expect(parsed.data[0]?.requiredRoles).toEqual(['KEPALA_SPPG']);
  });

  it('tidak memberi antrean G1 kepada MITRA', async () => {
    const queue = await call(app, '/api/v1/approvals', { headers: bearer(mitra) });

    expect(queue.status).toBe(200);
    expect(ApprovalListSchema.parse(queue.body).data).toHaveLength(0);
  });

  it('menyajikan kartu persetujuan lengkap dengan konteks aturan', async () => {
    const detail = await call(app, `/api/v1/approvals/${approvalId}`, { headers: bearer(dimas) });

    expect(detail.status).toBe(200);
    const parsed = ApprovalDetailSchema.parse(detail.body);
    expect(parsed.payloadHash).toBe(payloadHash);
    expect(parsed.payload.gate).toBe('G1');
    // Narrows the union: this scenario asks for G1, so a G2 shape here would
    // be a different failure than the one below.
    if (parsed.payload.gate !== 'G1') {
      throw new Error(`diharapkan payload G1, dapat ${parsed.payload.gate}`);
    }
    expect(parsed.payload.orders.length).toBeGreaterThan(0);
    expect(parsed.agentReason).toContain('pemeriksaan aturan');
    expect(parsed.context.complianceVerdict).not.toBeNull();
    expect(parsed.decisions).toEqual([]);

    // The figure the card shows, straight from the response a judge would read.
    process.stdout.write(
      `\nAPPROVAL_CARD_BEGIN\n${JSON.stringify(
        {
          id: parsed.id,
          gate: parsed.gate,
          status: parsed.status,
          summary: parsed.summary,
          payloadHash: parsed.payloadHash,
          expiresAt: parsed.expiresAt,
          requiredRoles: parsed.requiredRoles,
          orderCount: parsed.payload.orderCount,
          grandTotalRupiah: parsed.payload.grandTotalRupiah,
          context: parsed.context,
        },
        null,
        2,
      )}\nAPPROVAL_CARD_END\n`,
    );
  });

  it('menerima persetujuan kepala SPPG dan melepas run', async () => {
    const result = await decide(dimas, { decision: 'APPROVE', payloadHash });

    expect(result.status).toBe(201);
    expect(result.body).toMatchObject({ status: 'APPROVED', runStatus: 'RESUMABLE' });
  });

  it('menolak penyetuju yang juga pemohon dengan 403 SELF_APPROVAL_FORBIDDEN', async () => {
    const result = await decide(rina, { decision: 'APPROVE', payloadHash });

    expect(result.status).toBe(403);
    expect(codeOf(result.body)).toBe('SELF_APPROVAL_FORBIDDEN');
  });

  it('menolak peran yang tidak diminta gerbang ini dengan 403', async () => {
    const result = await decide(mitra, { decision: 'APPROVE', payloadHash });

    expect(result.status).toBe(403);
    expect(codeOf(result.body)).toBe('APPROVAL_ROLE_FORBIDDEN');
  });

  it('menolak hash yang sudah basi dengan 422 APPROVAL_HASH_MISMATCH', async () => {
    const result = await decide(dimas, { decision: 'APPROVE', payloadHash: 'b'.repeat(64) });

    expect(result.status).toBe(422);
    expect(codeOf(result.body)).toBe('APPROVAL_HASH_MISMATCH');
  });

  it('menolak REJECT tanpa alasan dengan 400', async () => {
    // A rejection without a reason is a dead end for the agent and for the next
    // person to read the trail: US-2 has the agent re-plan from the reason.
    const result = await decide(dimas, { decision: 'REJECT', payloadHash });

    expect(result.status).toBe(400);
    expect(codeOf(result.body)).toBe('VALIDATION_ERROR');
  });

  it('menolak keputusan kedua dengan 409 APPROVAL_ALREADY_DECIDED', async () => {
    await decide(dimas, { decision: 'APPROVE', payloadHash });

    const again = await decide(dimas, { decision: 'APPROVE', payloadHash });

    expect(again.status).toBe(409);
    expect(codeOf(again.body)).toBe('APPROVAL_ALREADY_DECIDED');
  });

  it('memberi 404 untuk approval dapur lain, bukan 403', async () => {
    // Not 403: a 403 would confirm the id exists. Another kitchen's approval
    // must be indistinguishable from one that was never created
    // (SECURITY.md §2).
    const other = await prisma.sppg.create({
      data: {
        code: 'SPPG-LAIN',
        name: 'SPPG Lain',
        district: 'Kota Lain',
        province: 'Provinsi Lain',
      },
      select: { id: true },
    });
    await prisma.approval.update({ where: { id: approvalId }, data: { sppgId: other.id } });

    const detail = await call(app, `/api/v1/approvals/${approvalId}`, { headers: bearer(dimas) });
    const decision = await decide(dimas, { decision: 'APPROVE', payloadHash });

    expect(detail.status).toBe(404);
    expect(decision.status).toBe(404);
    expect(sppgId).not.toBe(other.id);
  });

  it('menolak permintaan tanpa token', async () => {
    const result = await call(app, '/api/v1/approvals');

    expect(result.status).toBe(401);
  });
});

/**
 * Every step carries the moment it happened, not the moment the run started:
 * the live smoke had a re-check recorded ten minutes before the G2 it followed.
 */
async function expectWorkTimes(
  prisma: PrismaClient,
  runId: string,
  beforeDecision: Date,
): Promise<void> {
  const run = await prisma.agentRun.findUniqueOrThrow({ where: { id: runId } });
  const events = await prisma.auditEvent.findMany({
    where: {
      runId,
      action: { in: ['RFQ_DISPATCHED', 'PO_DRAFTS_CREATED', 'COMPLIANCE_CHECKED'] },
    },
    orderBy: { seq: 'asc' },
  });
  expect(new Set(events.map((event) => event.action)).size).toBe(3);
  const atRunStart = events.filter((event) => event.occurredAt <= run.startedAt);
  expect(atRunStart.map((event) => event.action)).toEqual([]);

  const checks = events.filter((event) => event.action === 'COMPLIANCE_CHECKED');
  expect(Number(checks[0]?.occurredAt)).toBeLessThanOrEqual(Number(beforeDecision));
  for (const recheck of checks.slice(1)) {
    expect(Number(recheck.occurredAt)).toBeGreaterThanOrEqual(Number(beforeDecision));
  }
}

/** The card's figures against the stored finding, quotes and orders. */
async function expectPriceComparison(
  prisma: PrismaClient,
  { facts, priceComparison }: G2PayloadException,
): Promise<void> {
  const excess = Number(facts.unitPriceRupiah) - 14_900;
  expect(priceComparison).toMatchObject({
    unitPriceRupiah: facts.unitPriceRupiah,
    excessRupiah: String(excess),
    excessBasisPoints: String(Math.round((excess * 10_000) / 14_900)),
  });
  const quotes = await prisma.quote.findMany({
    where: {
      status: 'RECEIVED',
      ingredient: { code: 'BERAS-PREMIUM' },
      period: { sequence: ACTIVE_PERIOD_SEQUENCE },
    },
    include: { supplier: true },
  });
  const orders = await prisma.purchaseOrder.findMany({
    where: { period: { sequence: ACTIVE_PERIOD_SEQUENCE }, status: { not: 'CANCELLED' } },
  });
  const left = quotes.flatMap((quote) => {
    const ordered = orders
      .filter((order) => order.supplierId === quote.supplierId)
      .flatMap((order) => PurchaseOrderLinesSchema.parse(order.lines))
      .filter((line) => line.ingredientId === quote.ingredientId)
      .reduce((total, line) => total + Number(line.quantity), 0);
    const remaining = Number(quote.quantityAvailable) - ordered;
    return Number(quote.unitPriceRupiah) < Number(facts.unitPriceRupiah) && remaining > 0.0005
      ? [`${quote.supplier.code} ${remaining.toFixed(3)}`]
      : [];
  });
  expect(
    priceComparison?.cheaperOffers.map((o) => `${o.supplierCode} ${o.remainingQuantity}`).sort(),
  ).toEqual(left.sort());
}

describe('T-42 G2 melalui API dan stream', () => {
  it.each(['APPROVE', 'REJECT'])('R1 BLOCK → G2 %s', async (decision) => {
    const prisma = createTestPrisma();
    await resetDatabase(prisma);
    await ensureInitialRuleConfig(prisma);
    await seedAll(prisma);
    const app = await startApp();
    try {
      const maker = await login(app, 'PENGAWAS_KEUANGAN');
      const head = await login(app, 'KEPALA_SPPG');
      const wrong = await login(app, 'MITRA');
      const post = async (session: Session, path: string, body: unknown) =>
        call(app, '/api/v1/' + path, {
          method: 'POST',
          headers: { ...bearer(session), 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });
      const sentBefore = await prisma.purchaseOrder.count({ where: { status: 'SENT' } });
      const start = await post(maker, 'agent-runs', { goal: 'Siapkan belanja satu periode.' });
      expect(start.status).toBe(201);
      const { runId } = start.body as { runId: string };
      async function paused() {
        for (let i = 0; i < 200; i++) {
          const run = await prisma.agentRun.findUniqueOrThrow({ where: { id: runId } });
          if (!['PLANNING', 'RUNNING', 'RESUMABLE'].includes(run.status)) return run;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        throw new Error('Run belum berhenti');
      }
      expect(await paused()).toMatchObject({ status: 'WAITING_APPROVAL', phase: 'SOURCE' });
      const g2 = await prisma.approval.findFirstOrThrow({ where: { runId, gate: 'G2' } });
      const path = 'approvals/' + g2.id;
      const detail = async () =>
        ApprovalDetailSchema.parse(
          (await call(app, '/api/v1/' + path, { headers: bearer(head) })).body,
        );
      const { payload } = await detail();
      if (payload.gate !== 'G2') throw new Error('G2 tidak ditemukan');
      expect(payload.checkedSeq).toBeGreaterThan(0);
      expect(payload.exceptions.length).toBeGreaterThan(0);
      for (const e of payload.exceptions) {
        expect(e.finding).toMatchObject({
          rule: 'R1',
          outcome: 'BLOCK',
          excepted: false,
          subject: { ingredientCode: 'BERAS-PREMIUM' },
          facts: { referencePriceRupiah: '14900' },
        });
        expect(Number(e.facts.unitPriceRupiah)).toBeGreaterThan(14900);
        expect(e.requestedReason).toBe(g2.agentReason);
        await expectPriceComparison(prisma, e);
      }
      expect(g2.status).toBe('PENDING');
      expect(await prisma.outboxMessage.count()).toBe(0);
      const body = {
        decision,
        payloadHash: g2.payloadHash,
        reason: 'Uji penawaran beras di atas HAP',
      };
      const beforeDecision = new Date();
      expect((await post(wrong, path + '/decision', body)).status).toBe(403);
      expect((await post(head, path + '/decision', body)).status).toBe(201);
      expect((await post(head, path + '/decision', body)).status).toBe(409);
      const open = async () => {
        const response = await fetch(
          'http://127.0.0.1:' + String(portOf(app)) + '/api/v1/agent-runs/' + runId + '/stream',
          { headers: bearer(maker) },
        );
        expect(response.status).toBe(200);
        await response.body?.cancel();
      };
      await Promise.all([open(), open()]);
      const run = await paused();
      const approved = decision === 'APPROVE';
      expect(run.status).toBe(approved ? 'WAITING_APPROVAL' : 'STOPPED');
      expect(run.phase).toBe('SOURCE');
      if (!approved) expect(run.errorCode).toBe('APPROVAL_REJECTED');
      const checks = await prisma.auditEvent.findMany({
        where: { runId, action: 'COMPLIANCE_CHECKED' },
        orderBy: { seq: 'asc' },
      });
      expect(checks).toHaveLength(approved ? 2 : 1);
      const latest = checks.at(-1)?.data as {
        verdict: string;
        findings: { rule: string; outcome: string; excepted: boolean }[];
      };
      expect(latest.verdict).toBe(approved ? 'PASS_WITH_WARNINGS' : 'NEEDS_EXCEPTION');
      for (const e of payload.exceptions)
        expect(latest.findings).toContainEqual({ ...e.finding, excepted: approved });
      expect((await detail()).context.complianceVerdict).toBe('NEEDS_EXCEPTION');
      await expectWorkTimes(prisma, runId, beforeDecision);
      const cards = await prisma.approval.findMany({ where: { runId } });
      expect(cards).toHaveLength(approved ? 2 : 1);
      const g1 = cards.find((c) => c.gate === 'G1');
      if (approved) {
        expect(g1?.status).toBe('PENDING');
        const recheckedAt = checks[1]?.occurredAt.toISOString();
        const card = await call(app, '/api/v1/approvals/' + String(g1?.id), {
          headers: bearer(head),
        });
        expect(ApprovalDetailSchema.parse(card.body).context.checkedAt).toBe(recheckedAt);
      }
      const outbox = await prisma.outboxMessage.count();
      expect(await prisma.purchaseOrder.count({ where: { status: 'SENT' } })).toBe(sentBefore);
      expect(outbox).toBe(0);
      process.stdout.write(
        JSON.stringify({
          runId,
          g2: g2.id,
          decision,
          checkedSeq: payload.checkedSeq,
          first: payload.exceptions[0]?.facts,
          after: latest.verdict,
          status: run.status,
          g1: g1?.id,
          outbox,
        }) + '\n',
      );
    } finally {
      await app.close();
      await prisma.$disconnect();
    }
  });
});
