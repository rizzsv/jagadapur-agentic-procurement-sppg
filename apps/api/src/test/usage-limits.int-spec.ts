/**
 * What stands between a public demo and its Gemini bill (SECURITY.md §1).
 *
 * Through a real app over a real database: a limit is only worth something when
 * simultaneous requests cannot slip past it and a restart does not reset it, and
 * neither can be shown with a fake.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { DemoLoginResponseSchema, ErrorEnvelopeSchema, type UserRole } from '@dapurjaga/shared';

import { AppModule } from '../app.module.js';
import { parseEnv } from '../config/env.schema.js';
import { configureApp } from '../configure-app.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { seedAll } from '../seed/index.js';

import { DEMO_AS_OF, DEMO_GOAL } from './demo-app.js';
import {
  createTestPrisma,
  ensureInitialRuleConfig,
  requireDatabaseUrl,
  resetDatabase,
} from './integration-db.js';

const HOUR_MS = 3_600_000;
/**
 * Admitted, then stopped by manual mode after its plan because the days are not
 * written in full. A test of the counting need not shop.
 */
const QUICK_GOAL = 'Siapkan belanja akhir Januari.';
const UNNAMED_PAYMENT = 'Bayar tagihan yang sudah jatuh tempo.';
/** For the tests of the shared limits, whose requests all come from one address. */
const NO_ADDRESS_LIMIT = { AGENT_MAX_NEW_RUNS_PER_IP: '500' };

type RunStatus = 'PLANNING' | 'RUNNING' | 'WAITING_APPROVAL' | 'STOPPED';

describe('batas pemakaian demo publik', () => {
  let prisma: PrismaClient;
  let app: NestExpressApplication | null = null;
  let token = '';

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
  });

  afterEach(async () => {
    // A run cut off by the close would write into the next test's tables.
    await waitForQuiet();
    await app?.close();
    app = null;
  });

  async function startApp(env: NodeJS.ProcessEnv = {}): Promise<void> {
    await app?.close();
    const parsed = parseEnv({
      NODE_ENV: 'test',
      LOG_LEVEL: 'error',
      DATABASE_URL: requireDatabaseUrl(),
      AGENT_MODE: 'manual',
      DEMO_AS_OF,
      ...env,
    });
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.forRoot(parsed)],
    }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app, parsed);
    await app.listen(0, '127.0.0.1');
    token = await login('PENGAWAS_KEUANGAN');
  }

  async function post(
    path: string,
    body: unknown,
    headers: Record<string, string> = {},
  ): Promise<{ status: number; body: unknown }> {
    const response = await fetch(`${await baseUrl()}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  async function baseUrl(): Promise<string> {
    if (app === null) {
      throw new Error('Aplikasi uji belum jalan');
    }
    return `${await app.getUrl()}/api/v1`;
  }

  async function login(role: UserRole): Promise<string> {
    const { body } = await post('/auth/demo-login', { role });
    return DemoLoginResponseSchema.parse(body).accessToken;
  }

  const startRun = (goal = QUICK_GOAL, headers: Record<string, string> = {}) =>
    post('/agent-runs', { goal }, { authorization: `Bearer ${token}`, ...headers });

  /** Puts a run in the database as some earlier process left it. */
  async function givenRun(status: RunStatus, ageMs: number): Promise<string> {
    const at = new Date(Date.now() - ageMs);
    const [period, user] = await Promise.all([
      prisma.period.findFirstOrThrow({
        where: { status: 'ACTIVE' },
        orderBy: { sequence: 'desc' },
      }),
      prisma.user.findFirstOrThrow({ where: { role: 'PENGAWAS_KEUANGAN' } }),
    ]);
    const { id } = await prisma.agentRun.create({
      data: {
        periodId: period.id,
        createdById: user.id,
        goal: 'Run yang sudah ada',
        status,
        promptVersion: 'uji',
        model: 'uji',
        ruleConfigVersion: 1,
        startedAt: at,
        updatedAt: at,
      },
      select: { id: true },
    });
    return id;
  }

  /** Every refusal, whichever limit made it, in the repo's one error shape. */
  function expectRefusal(result: { status: number; body: unknown }, message: string): void {
    expect(result.status).toBe(429);
    const { error } = ErrorEnvelopeSchema.parse(result.body);
    expect(error.code).toBe('RATE_LIMITED');
    expect(error.message).toContain(message);
  }

  describe('run baru per jendela', () => {
    it('should admit up to the limit, refuse the next, and write nothing for it', async () => {
      await startApp({ AGENT_MAX_NEW_RUNS: '3' });
      await givenRun('STOPPED', HOUR_MS);
      await givenRun('WAITING_APPROVAL', 2 * HOUR_MS);

      expect((await startRun()).status).toBe(201);
      const events = await waitForQuiet();

      expectRefusal(await startRun(), 'Batas 3 run baru per 6 jam');
      expect(await prisma.agentRun.count()).toBe(3);
      expect(await prisma.auditEvent.count()).toBe(events);
    });

    it('should not count a run that has left the window', async () => {
      await startApp({ AGENT_MAX_NEW_RUNS: '1' });
      await givenRun('STOPPED', 6 * HOUR_MS + 1_000);

      expect((await startRun()).status).toBe(201);
    });

    it('should still refuse after the instance restarts', async () => {
      const env = { AGENT_MAX_NEW_RUNS: '1' };
      await startApp(env);
      expect((await startRun()).status).toBe(201);
      await waitForQuiet();

      await startApp(env);

      expectRefusal(await startRun(), 'Batas 1 run baru');
    });
  });

  describe('run bersamaan', () => {
    it('should admit below the limit and refuse at it', async () => {
      await startApp();
      await givenRun('RUNNING', 10_000);
      expect((await startRun()).status).toBe(201);
      await waitForQuiet();

      await givenRun('PLANNING', 10_000);

      expectRefusal(await startRun(), 'sedang mengerjakan 2 run');
    });

    it('should not count a run that is waiting for a person', async () => {
      await startApp();
      await givenRun('WAITING_APPROVAL', 10_000);
      await givenRun('WAITING_APPROVAL', 10_000);

      expect((await startRun()).status).toBe(201);
    });

    it('should not let runs that died with their process hold the places', async () => {
      await startApp();
      await givenRun('RUNNING', 7 * 60_000);
      await givenRun('PLANNING', 7 * 60_000);

      expect((await startRun()).status).toBe(201);
    });

    it('should let exactly as many through as there is room for, all at once', async () => {
      await startApp({
        ...NO_ADDRESS_LIMIT,
        AGENT_MAX_NEW_RUNS: '4',
        AGENT_MAX_CONCURRENT_RUNS: '20',
      });

      const results = await Promise.all(Array.from({ length: 20 }, () => startRun()));

      expect(results.filter(({ status }) => status === 201)).toHaveLength(4);
      expect(results.filter(({ status }) => status === 429)).toHaveLength(16);
      expect(await prisma.agentRun.count()).toBe(4);
    });

    it('should not break the run at work when a crowd is being refused', async () => {
      await startApp({ ...NO_ADDRESS_LIMIT, AGENT_MAX_NEW_RUNS: '1' });
      const { body } = await startRun(DEMO_GOAL);

      const results = await Promise.all(Array.from({ length: 100 }, () => startRun()));

      expect(results.every(({ status }) => status === 429)).toBe(true);
      await waitForStatus((body as { runId: string }).runId, 'WAITING_APPROVAL');
    });
  });

  describe('run baru per alamat', () => {
    const from = (address: string) => ({ 'x-forwarded-for': address });
    const env = {
      TRUST_PROXY_HOPS: '1',
      AGENT_MAX_NEW_RUNS_PER_IP: '2',
      AGENT_MAX_CONCURRENT_RUNS: '20',
    };

    it('should refuse one address past its limit, write nothing, and still serve another', async () => {
      await startApp(env);

      expect((await startRun(QUICK_GOAL, from('203.0.113.7'))).status).toBe(201);
      // Another left end each time: the caller wrote that part.
      expect((await startRun(QUICK_GOAL, from('10.0.0.1, 203.0.113.7'))).status).toBe(201);
      expectRefusal(
        await startRun(QUICK_GOAL, from('10.0.0.2, 203.0.113.7')),
        'Batas 2 run baru per 6 jam untuk satu jaringan',
      );
      expect(await prisma.agentRun.count()).toBe(2);
      expect((await startRun(QUICK_GOAL, from('203.0.113.8'))).status).toBe(201);
    });

    it('should let exactly its limit through when they all come at once', async () => {
      await startApp(env);

      const results = await Promise.all(
        Array.from({ length: 20 }, () => startRun(QUICK_GOAL, from('203.0.113.7'))),
      );

      expect(results.filter(({ status }) => status === 201)).toHaveLength(2);
      expect(await prisma.agentRun.count()).toBe(2);
    });

    it('should not charge an address for a run that never started', async () => {
      await startApp({ ...env, AGENT_MAX_CONCURRENT_RUNS: '1' });
      const busy = await givenRun('RUNNING', 0);
      for (const goal of [QUICK_GOAL, QUICK_GOAL, UNNAMED_PAYMENT, 'x']) {
        expect((await startRun(goal, from('203.0.113.7'))).status).toBeGreaterThanOrEqual(400);
      }
      await prisma.agentRun.update({ where: { id: busy }, data: { status: 'STOPPED' } });

      expect((await startRun(QUICK_GOAL, from('203.0.113.7'))).status).toBe(201);
    });

    it('should leave reading a run alone once the address is used up', async () => {
      await startApp({ ...env, AGENT_MAX_NEW_RUNS_PER_IP: '1' });
      const { body } = await startRun(QUICK_GOAL, from('203.0.113.7'));
      expect((await startRun(QUICK_GOAL, from('203.0.113.7'))).status).toBe(429);

      const { runId } = body as { runId: string };
      const paths = ['', '/steps', '/audit', '/stream'];
      const answers = await Promise.all(
        paths.map(async (path) => {
          const response = await fetch(`${await baseUrl()}/agent-runs/${runId}${path}`, {
            headers: { authorization: `Bearer ${token}`, ...from('203.0.113.7') },
          });
          await response.body?.cancel();
          return response.status;
        }),
      );
      expect(answers).toEqual([200, 200, 200, 200]);
    });
  });

  it('should refuse a payment without an invoice number before it costs anybody a place', async () => {
    await startApp({ ...NO_ADDRESS_LIMIT, AGENT_MAX_NEW_RUNS: '1' });

    const results = await Promise.all(Array.from({ length: 10 }, () => startRun(UNNAMED_PAYMENT)));

    expect(results.map(({ status }) => status)).toEqual(Array.from({ length: 10 }, () => 400));
    const { error } = ErrorEnvelopeSchema.parse(results[0]?.body);
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.message).toContain('tanpa menyebut nomor tagihan');
    expect(await prisma.agentRun.count()).toBe(0);
    expect((await startRun()).status).toBe(201);
  });

  it('should carry an approved run on while every limit is full', async () => {
    await startApp({
      AGENT_MAX_NEW_RUNS: '1',
      AGENT_MAX_CONCURRENT_RUNS: '1',
      AGENT_MAX_NEW_RUNS_PER_IP: '1',
    });
    const { body } = await startRun(DEMO_GOAL);
    const { runId } = body as { runId: string };
    await waitForStatus(runId, 'WAITING_APPROVAL');
    await givenRun('RUNNING', 0);
    expect((await startRun()).status).toBe(429);

    const { id, payloadHash } = await prisma.approval.findFirstOrThrow({ where: { runId } });
    const head = await login('KEPALA_SPPG');
    const decided = await post(
      `/approvals/${id}/decision`,
      { decision: 'APPROVE', payloadHash },
      { authorization: `Bearer ${head}` },
    );
    expect(decided.status).toBeLessThan(300);
    const stream = await fetch(`${await baseUrl()}/agent-runs/${runId}/stream`, {
      headers: { authorization: `Bearer ${token}` },
    });

    expect(stream.status).toBe(200);
    await waitForStatus(runId, 'COMPLETED');
    await stream.body?.cancel();
  });

  describe('login demo', () => {
    const attempt = (forwardedFor: string) =>
      post('/auth/demo-login', { role: 'MITRA' }, { 'x-forwarded-for': forwardedFor });

    it('should refuse one address past its limit and still serve another', async () => {
      await startApp({ DEMO_LOGIN_MAX_PER_MINUTE: '2', TRUST_PROXY_HOPS: '1' });

      expect((await attempt('203.0.113.7')).status).toBe(200);
      expect((await attempt('203.0.113.7')).status).toBe(200);
      expectRefusal(await attempt('203.0.113.7'), 'Terlalu banyak percobaan masuk');
      expect((await attempt('203.0.113.8')).status).toBe(200);
    });

    it('should not be fooled by an address the caller put in the header', async () => {
      await startApp({ DEMO_LOGIN_MAX_PER_MINUTE: '2', TRUST_PROXY_HOPS: '1' });

      // What the caller wrote comes first; the proxy appends what it saw.
      expect((await attempt('10.0.0.1, 203.0.113.7')).status).toBe(200);
      expect((await attempt('10.0.0.2, 203.0.113.7')).status).toBe(200);
      expect((await attempt('10.0.0.3, 203.0.113.7')).status).toBe(429);
    });

    it('should ignore the header altogether when there is no proxy', async () => {
      // The app's own login in `startApp` is the first of the two.
      await startApp({ DEMO_LOGIN_MAX_PER_MINUTE: '2' });

      expect((await attempt('203.0.113.1')).status).toBe(200);
      expect((await attempt('203.0.113.2')).status).toBe(429);
    });
  });

  async function waitForStatus(runId: string, status: string): Promise<void> {
    await poll(`run ${runId} ${status}`, async () => {
      const run = await prisma.agentRun.findUniqueOrThrow({ where: { id: runId } });
      return run.status === status;
    });
  }

  /** Waits until no started run is still writing, then counts the audit trail. */
  async function waitForQuiet(): Promise<number> {
    await poll('run selesai', async () => {
      const busy = await prisma.agentRun.count({
        where: { status: { in: ['PLANNING', 'RUNNING'] }, goal: QUICK_GOAL },
      });
      return busy === 0;
    });
    return prisma.auditEvent.count();
  }
});

async function poll(what: string, isDone: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 15_000;
  while (!(await isDone())) {
    if (Date.now() > deadline) {
      throw new Error(`Belum tercapai dalam 15 detik: ${what}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
