/**
 * The HTTP surface the web app is built against (KAN-31).
 *
 * A real Nest app on a real port against a real database and the real seed,
 * because every claim here is about something only a request can establish:
 * which routes the guards actually cover, what CORS really answers, and whether
 * a route exists at all when its flag is off. A unit test of a guard proves the
 * guard; it cannot prove that the guard was wired to the route.
 */

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

import { afterAll, afterEach, beforeAll, describe, expect, it } from '@jest/globals';
import { VersioningType, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  DemoLoginResponseSchema,
  MeResponseSchema,
  parseGoldenRunFixture,
  PeriodDashboardSchema,
  type UserRole,
} from '@dapurjaga/shared';

import { AppModule } from '../app.module.js';
import { DomainExceptionFilter } from '../common/filters/domain-exception.filter.js';
import { parseEnv } from '../config/env.schema.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { seedAll } from '../../prisma/seed/index.js';

import {
  createTestPrisma,
  ensureInitialRuleConfig,
  requireDatabaseUrl,
  resetDatabase,
} from './integration-db.js';

/** The day before the first service date, so 4 January reads as tomorrow. */
const DEMO_AS_OF = '2027-01-03';
const ALLOWED_ORIGIN = 'http://localhost:3000';
const FOREIGN_ORIGIN = 'https://penyerang.example';

interface AppOptions {
  readonly demoEndpoints?: boolean;
  readonly demoAsOf?: string;
}

function envFor(options: AppOptions): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'test',
    DATABASE_URL: requireDatabaseUrl(),
    WEB_ORIGINS: `${ALLOWED_ORIGIN},https://dapurjaga.vercel.app`,
    // Left unset on purpose: outside production the API falls back to the
    // development key and says so in the log, which is the behaviour under test
    // everywhere else in this file.
    ...(options.demoEndpoints === true ? { DEMO_ENDPOINTS: 'true' } : {}),
    ...(options.demoAsOf === undefined ? {} : { DEMO_AS_OF: options.demoAsOf }),
  };
}

async function startApp(options: AppOptions = {}): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.forRoot(parseEnv(envFor(options)))],
  }).compile();

  const app = moduleRef.createNestApplication();
  // The same wiring `main.ts` does, because what is being checked is what the
  // deployed process answers. CORS in particular only exists if it is enabled
  // here; asserting on it against an app that never enabled it would be
  // asserting on nothing.
  app.enableCors({
    origin: parseEnv(envFor(options)).WEB_ORIGINS,
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['authorization', 'content-type', 'idempotency-key', 'last-event-id'],
    credentials: false,
    maxAge: 86_400,
  });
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
  headers: Headers;
}

async function call(
  app: INestApplication,
  path: string,
  init: RequestInit = {},
): Promise<HttpResult> {
  const response = await fetch(`http://127.0.0.1:${String(portOf(app))}${path}`, init);
  const text = await response.text();
  return {
    status: response.status,
    body: text === '' ? null : (JSON.parse(text) as unknown),
    headers: response.headers,
  };
}

async function login(app: INestApplication, role: UserRole): Promise<string> {
  const result = await call(app, '/api/v1/auth/demo-login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ role }),
  });
  expect(result.status).toBe(200);
  return DemoLoginResponseSchema.parse(result.body).accessToken;
}

function bearer(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}

describe('API untuk frontend (KAN-31)', () => {
  let prisma: PrismaClient;
  let app: INestApplication | null = null;

  beforeAll(async () => {
    prisma = createTestPrisma();
    await resetDatabase(prisma);
    await ensureInitialRuleConfig(prisma);
    // The real seed, not the synthetic fixture: the dashboard's figures are
    // asserted against the seeded menu, and a fixture would let them agree
    // with each other while both disagreed with the demo.
    await seedAll(prisma);
  });

  afterEach(async () => {
    await app?.close();
    app = null;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe('login demo', () => {
    it('should hand every role a token that GET /me accepts', async () => {
      app = await startApp();

      for (const role of ['PENGAWAS_KEUANGAN', 'KEPALA_SPPG', 'MITRA'] as const) {
        const result = await call(app, '/api/v1/auth/demo-login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ role }),
        });

        expect(result.status).toBe(200);
        const login = DemoLoginResponseSchema.parse(result.body);
        expect(login.user.role).toBe(role);

        const me = await call(app, '/api/v1/me', { headers: bearer(login.accessToken) });
        expect(me.status).toBe(200);
        const profile = MeResponseSchema.parse(me.body);
        expect(profile.user.id).toBe(login.user.id);
        expect(profile.user.role).toBe(role);
        expect(profile.sppgName).toBe('SPPG Melati');

        // Printed so the PR can quote a real response rather than one written
        // by hand. The token itself is replaced by its shape: a CI log is
        // readable by anyone who can see the run, and a string shaped like a
        // JWT in it is both a finding for the secret scanner and an invitation
        // to copy. Its length and segment count still prove it is one.
        const segments = login.accessToken.split('.');
        process.stdout.write(
          `DEMO_LOGIN_METRICS${JSON.stringify(
            {
              request: { role },
              response: {
                accessToken: `<JWT ${String(segments.length)} bagian, ${String(login.accessToken.length)} karakter>`,
                expiresAt: login.expiresAt,
                user: login.user,
              },
              me: profile,
            },
            null,
            2,
          )}DEMO_LOGIN_METRICS_END\n`,
        );
      }
    });

    it('should return the seeded account, not a new one', async () => {
      app = await startApp();
      const before = await prisma.user.count();

      await login(app, 'PENGAWAS_KEUANGAN');
      await login(app, 'PENGAWAS_KEUANGAN');

      // A login that created a missing user would paper over an unseeded
      // database, and the dashboard would then answer with an empty kitchen.
      expect(await prisma.user.count()).toBe(before);
    });

    it('should expire the token twelve hours out', async () => {
      app = await startApp();

      const result = await call(app, '/api/v1/auth/demo-login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'KEPALA_SPPG' }),
      });
      const login = DemoLoginResponseSchema.parse(result.body);
      const hours = (Date.parse(login.expiresAt) - Date.now()) / 3_600_000;

      expect(hours).toBeGreaterThan(11.9);
      expect(hours).toBeLessThanOrEqual(12);
    });

    it('should refuse a role it does not know', async () => {
      app = await startApp();

      const result = await call(app, '/api/v1/auth/demo-login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'SUPERADMIN' }),
      });

      expect(result.status).toBe(400);
      expect(result.body).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
    });

    it('should refuse a request that tries to choose its own kitchen', async () => {
      // `strictObject`: the kitchen comes from the seeded account and never
      // from the caller, and a request that believes otherwise hears about it.
      app = await startApp();

      const result = await call(app, '/api/v1/auth/demo-login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'MITRA', sppgId: 'dapur-orang-lain' }),
      });

      expect(result.status).toBe(400);
    });

    it('should write no audit event', async () => {
      // Signing in changes no data. Recording every button press on a demo
      // stand into an append-only chain would be noise the audit page renders.
      app = await startApp();
      const before = await prisma.auditEvent.count();

      await login(app, 'MITRA');

      expect(await prisma.auditEvent.count()).toBe(before);
    });
  });

  describe('guard', () => {
    it('should answer 401 without a token', async () => {
      app = await startApp();

      for (const path of [
        '/api/v1/me',
        '/api/v1/periods/active/dashboard',
        '/api/v1/audit/verify',
      ]) {
        const result = await call(app, path);
        expect(result.status).toBe(401);
        expect(result.body).toMatchObject({ error: { code: 'UNAUTHORIZED' } });
      }
    });

    it('should answer 401 for a forged token', async () => {
      app = await startApp();
      const token = await login(app, 'MITRA');
      const [header, body] = token.split('.') as [string, string, string];

      const forged = `${header}.${body}.tandatanganpalsu`;
      const result = await call(app, '/api/v1/me', { headers: bearer(forged) });

      expect(result.status).toBe(401);
    });

    it('should answer 401 for a token in a query parameter', async () => {
      // Header only (ADR-006). A query parameter is how tokens reach access
      // logs and browser history.
      app = await startApp();
      const token = await login(app, 'MITRA');

      const result = await call(app, `/api/v1/me?access_token=${token}`);

      expect(result.status).toBe(401);
    });

    it('should keep /health and /auth/demo-login public', async () => {
      app = await startApp();

      expect((await call(app, '/api/v1/health')).status).toBe(200);
    });

    it('should let a MITRA read but not start a run', async () => {
      app = await startApp();
      const mitra = await login(app, 'MITRA');

      const dashboard = await call(app, '/api/v1/periods/active/dashboard', {
        headers: bearer(mitra),
      });
      expect(dashboard.status).toBe(200);

      const started = await call(app, '/api/v1/agent-runs', {
        method: 'POST',
        headers: { ...bearer(mitra), 'content-type': 'application/json' },
        body: JSON.stringify({ goal: 'Siapkan belanja untuk 2027-01-04.' }),
      });

      // 403, not 401: signing in again will not help, and the message says
      // which role is required so the answer is actionable.
      expect(started.status).toBe(403);
      expect(started.body).toMatchObject({ error: { code: 'FORBIDDEN' } });
      expect(JSON.stringify(started.body)).toContain('PENGAWAS_KEUANGAN');
    });

    it('should refuse a run from a token whose account was deactivated', async () => {
      // A token lives twelve hours and carries the role it was minted with, so
      // without this check deactivating somebody would have no effect on the
      // one route that sets the agent loose until their token expired.
      app = await startApp();
      const token = await login(app, 'PENGAWAS_KEUANGAN');
      const rina = await prisma.user.findFirstOrThrow({
        where: { role: 'PENGAWAS_KEUANGAN' },
        select: { id: true },
      });

      await prisma.user.update({ where: { id: rina.id }, data: { isActive: false } });
      try {
        const started = await call(app, '/api/v1/agent-runs', {
          method: 'POST',
          headers: { ...bearer(token), 'content-type': 'application/json' },
          body: JSON.stringify({ goal: 'Siapkan belanja untuk 2027-01-04.' }),
        });

        expect(started.status).toBe(401);
      } finally {
        await prisma.user.update({ where: { id: rina.id }, data: { isActive: true } });
      }
    });

    it('should stop answering GET /me for a deactivated account', async () => {
      app = await startApp();
      const token = await login(app, 'MITRA');
      const mitra = await prisma.user.findFirstOrThrow({
        where: { role: 'MITRA' },
        select: { id: true },
      });

      await prisma.user.update({ where: { id: mitra.id }, data: { isActive: false } });
      try {
        expect((await call(app, '/api/v1/me', { headers: bearer(token) })).status).toBe(404);
      } finally {
        await prisma.user.update({ where: { id: mitra.id }, data: { isActive: true } });
      }
    });

    it('should refuse a KEPALA_SPPG starting a run too', async () => {
      app = await startApp();
      const kepala = await login(app, 'KEPALA_SPPG');

      const started = await call(app, '/api/v1/agent-runs', {
        method: 'POST',
        headers: { ...bearer(kepala), 'content-type': 'application/json' },
        body: JSON.stringify({ goal: 'Siapkan belanja untuk 2027-01-04.' }),
      });

      expect(started.status).toBe(403);
    });

    it('should let a signed-in user read the SSE stream with a header', async () => {
      // EventSource cannot set headers, which is why the panel uses `fetch`
      // streaming (ADR-005). This asserts the header path works end to end.
      app = await startApp();
      const token = await login(app, 'MITRA');
      const period = await prisma.period.findFirstOrThrow({
        where: { status: 'ACTIVE' },
        orderBy: { sequence: 'desc' },
      });
      const user = await prisma.user.findFirstOrThrow({ where: { role: 'PENGAWAS_KEUANGAN' } });
      const run = await prisma.agentRun.create({
        data: {
          periodId: period.id,
          createdById: user.id,
          goal: 'Siapkan belanja untuk 4 Januari 2027.',
          status: 'WAITING_APPROVAL',
          promptVersion: 'uji',
          model: 'manual',
          ruleConfigVersion: 1,
        },
      });

      const response = await fetch(
        `http://127.0.0.1:${String(portOf(app))}/api/v1/agent-runs/${run.id}/stream`,
        { headers: bearer(token) },
      );

      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('text/event-stream');
      await response.body?.cancel();
      // The seed below this file's tests is shared, and it has no runs.
      await prisma.agentRun.delete({ where: { id: run.id } });
    });

    it('should answer 404 on the stream of a run that does not exist', async () => {
      app = await startApp();
      const token = await login(app, 'MITRA');

      const result = await call(app, '/api/v1/agent-runs/tidak-ada/stream', {
        headers: bearer(token),
      });

      expect(result.status).toBe(404);
    });

    it('should answer 401 on the stream without a token', async () => {
      app = await startApp();

      const result = await call(app, '/api/v1/agent-runs/tidak-ada/stream');

      expect(result.status).toBe(401);
    });
  });

  describe('CORS', () => {
    it('should allow a preflight from an allowed origin', async () => {
      app = await startApp();

      const result = await call(app, '/api/v1/periods/active/dashboard', {
        method: 'OPTIONS',
        headers: {
          origin: ALLOWED_ORIGIN,
          'access-control-request-method': 'GET',
          'access-control-request-headers': 'authorization',
        },
      });

      expect(result.status).toBeLessThan(300);
      expect(result.headers.get('access-control-allow-origin')).toBe(ALLOWED_ORIGIN);
      expect(result.headers.get('access-control-allow-headers')?.toLowerCase()).toContain(
        'authorization',
      );
    });

    it('should not echo an origin it was not given', async () => {
      // The assertion that matters is the absence of the header: a browser
      // blocks on its absence, and `*` would let any page spend a token it was
      // handed.
      app = await startApp();

      const result = await call(app, '/api/v1/periods/active/dashboard', {
        method: 'OPTIONS',
        headers: {
          origin: FOREIGN_ORIGIN,
          'access-control-request-method': 'GET',
          'access-control-request-headers': 'authorization',
        },
      });

      expect(result.headers.get('access-control-allow-origin')).not.toBe(FOREIGN_ORIGIN);
      expect(result.headers.get('access-control-allow-origin')).not.toBe('*');
    });

    it('should allow the production origin too', async () => {
      app = await startApp();

      const result = await call(app, '/api/v1/health', {
        method: 'OPTIONS',
        headers: {
          origin: 'https://dapurjaga.vercel.app',
          'access-control-request-method': 'GET',
        },
      });

      expect(result.headers.get('access-control-allow-origin')).toBe(
        'https://dapurjaga.vercel.app',
      );
    });
  });

  describe('dashboard periode', () => {
    it('should report the seeded budget and the next service date', async () => {
      app = await startApp({ demoAsOf: DEMO_AS_OF });
      const token = await login(app, 'PENGAWAS_KEUANGAN');

      const result = await call(app, '/api/v1/periods/active/dashboard', {
        headers: bearer(token),
      });

      expect(result.status).toBe(200);
      const dashboard = PeriodDashboardSchema.parse(result.body);
      process.stdout.write(
        `PERIOD_DASHBOARD_METRICS${JSON.stringify(dashboard, null, 2)}PERIOD_DASHBOARD_METRICS_END\n`,
      );

      expect(dashboard.sequence).toBe(4);
      expect(dashboard.status).toBe('ACTIVE');
      expect(dashboard.nextServiceDate?.serviceDate).toBe('2027-01-04');
      expect(dashboard.nextServiceDate?.portionsTotal).toBe(3_000);
      expect(dashboard.nextServiceDate?.groups).toStrictEqual([
        { groupCode: 'kelompokA', portions: 1_200, budgetPerPortionRupiah: '8000' },
        { groupCode: 'kelompokB', portions: 1_800, budgetPerPortionRupiah: '10000' },
      ]);
      // 1.200 x Rp8.000 + 1.800 x Rp10.000, the same arithmetic R5 uses.
      expect(dashboard.nextServiceDate?.budgetRupiah).toBe('27600000');
      // Ten service dates at that figure.
      expect(dashboard.budget.budgetTotalRupiah).toBe('276000000');
      // The seed's three orders waiting for G4 and eight waiting to be matched. The agent
      // has drafted nothing yet.
      expect(dashboard.budget.committedRupiah).toBe('14028000');
      expect(dashboard.budget.draftedRupiah).toBe('0');
      expect(dashboard.budget.remainingRupiah).toBe('261972000');
      expect(dashboard.lastRun).toBeNull();
    });

    it('should answer the same for the period by id', async () => {
      app = await startApp({ demoAsOf: DEMO_AS_OF });
      const token = await login(app, 'KEPALA_SPPG');

      const active = PeriodDashboardSchema.parse(
        (await call(app, '/api/v1/periods/active/dashboard', { headers: bearer(token) })).body,
      );
      const byId = await call(app, `/api/v1/periods/${active.periodId}/dashboard`, {
        headers: bearer(token),
      });

      expect(byId.status).toBe(200);
      expect(PeriodDashboardSchema.parse(byId.body).periodId).toBe(active.periodId);
    });

    it('should 404 a period id that is not this kitchen, without saying which', async () => {
      app = await startApp({ demoAsOf: DEMO_AS_OF });
      const token = await login(app, 'MITRA');

      const result = await call(app, '/api/v1/periods/periode-orang-lain/dashboard', {
        headers: bearer(token),
      });

      expect(result.status).toBe(404);
    });

    it('should report no next service date once the period is cooked out', async () => {
      app = await startApp({ demoAsOf: '2027-02-01' });
      const token = await login(app, 'PENGAWAS_KEUANGAN');

      const dashboard = PeriodDashboardSchema.parse(
        (await call(app, '/api/v1/periods/active/dashboard', { headers: bearer(token) })).body,
      );

      // A real state — the last day has been cooked — and the panel shows it as
      // such rather than as an empty row that looks like a loading failure.
      expect(dashboard.nextServiceDate).toBeNull();
      expect(dashboard.budget.budgetTotalRupiah).toBe('276000000');
    });

    it('should echo the asOf it used, so DEMO_AS_OF is visible', async () => {
      app = await startApp({ demoAsOf: DEMO_AS_OF });
      const token = await login(app, 'PENGAWAS_KEUANGAN');

      const dashboard = PeriodDashboardSchema.parse(
        (await call(app, '/api/v1/periods/active/dashboard', { headers: bearer(token) })).body,
      );

      // 10.00 WIB plus the moments the app has been up, still the same day.
      expect(dashboard.asOf).toMatch(/^2027-01-03T03:0\d:/u);
    });
  });

  describe('POST /demo/reset', () => {
    const RESET = '/api/v1/demo/reset';

    async function resetAs(role: UserRole): Promise<HttpResult> {
      const token = await login(app!, role);
      return call(app!, RESET, { method: 'POST', headers: bearer(token) });
    }

    it('should not exist at all when DEMO_ENDPOINTS is off', async () => {
      app = await startApp();

      expect((await resetAs('KEPALA_SPPG')).status).toBe(404);
    });

    it('should refuse a caller without a token, and one without the role', async () => {
      app = await startApp({ demoEndpoints: true });

      expect((await call(app, RESET, { method: 'POST' })).status).toBe(401);
      expect((await resetAs('PENGAWAS_KEUANGAN')).status).toBe(403);
      expect((await resetAs('MITRA')).status).toBe(403);
    });

    it('should reset once, then answer 429 inside thirty seconds', async () => {
      app = await startApp({ demoEndpoints: true });
      await prisma.quote.updateMany({ data: { supplierNote: 'belum direset' } });

      const first = await resetAs('KEPALA_SPPG');

      expect(first.status).toBe(200);
      expect(first.body).toMatchObject({
        host: new URL(requireDatabaseUrl()).hostname,
        mockEntriesCleared: {
          purchaseOrderAcks: 0,
          payments: 0,
          rfqResponses: 0,
          supplierClaimAcks: 0,
        },
      });
      expect(JSON.stringify(first.body)).not.toContain(requireDatabaseUrl());
      expect(await prisma.quote.count({ where: { supplierNote: 'belum direset' } })).toBe(0);

      const second = await resetAs('KEPALA_SPPG');

      expect(second.status).toBe(429);
      expect(second.body).toMatchObject({ error: { code: 'RATE_LIMITED' } });
    });
  });

  describe('endpoint demo', () => {
    it('should not exist at all when DEMO_ENDPOINTS is off', async () => {
      app = await startApp();

      const result = await call(app, '/api/v1/demo/agent-run-sample/stream');

      // 404 and not 401 or 403: the module is not imported, so the route is
      // not registered. A guard answering 403 would confirm it exists.
      expect(result.status).toBe(404);
    });

    it('should replay the committed fixture when DEMO_ENDPOINTS is on', async () => {
      app = await startApp({ demoEndpoints: true });

      const response = await fetch(
        `http://127.0.0.1:${String(portOf(app))}/api/v1/demo/agent-run-sample/stream`,
      );

      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('text/event-stream');

      const frames = await readSseFrames(response, expectedFixtureLength());
      expect(frames).toHaveLength(expectedFixtureLength());
      expect(frames[0]?.event).toBe('plan.created');
      expect(frames.map((frame) => frame.event)).toStrictEqual(expectedFixtureEventNames());
    });

    it('should need no token, because that is what it is for', async () => {
      // Jonathan points the panel at it on day one, before login works. Safe
      // only because the route does not exist unless the flag is on.
      app = await startApp({ demoEndpoints: true });

      const response = await fetch(
        `http://127.0.0.1:${String(portOf(app))}/api/v1/demo/agent-run-sample/stream`,
      );

      expect(response.status).toBe(200);
      await response.body?.cancel();
    });
  });
});

/** The committed fixture, as the API resolves it. */
function fixtureFrames(): ReturnType<typeof parseGoldenRunFixture> {
  const require = createRequire(import.meta.url);
  const path = require.resolve('@dapurjaga/shared/fixtures/agent-run-golden.events.json');
  return parseGoldenRunFixture(JSON.parse(readFileSync(path, 'utf8')) as unknown);
}

function expectedFixtureLength(): number {
  return fixtureFrames().length;
}

function expectedFixtureEventNames(): string[] {
  return fixtureFrames().map((frame) => frame.event);
}

/**
 * Reads `count` SSE frames off a response and then stops.
 *
 * Stops rather than reading to the end, because the replay has a gap between
 * frames and waiting for a stream that has already given everything asked for
 * is how a test spends its timeout doing nothing.
 */
interface SseRead {
  event: string;
  data: unknown;
}

async function readSseFrames(response: Response, count: number): Promise<SseRead[]> {
  // Typed explicitly: `response.body` is `ReadableStream<any>` in these lib
  // types, and letting `any` through here would quietly disable type checking
  // on everything the decoder is handed.
  const reader: ReadableStreamDefaultReader<Uint8Array> | undefined = (
    response.body as ReadableStream<Uint8Array> | null
  )?.getReader();
  if (reader === undefined) {
    throw new Error('Stream tanpa body');
  }

  const decoder = new TextDecoder();
  const frames: SseRead[] = [];
  let buffer = '';

  try {
    while (frames.length < count) {
      const chunk = await reader.read();
      if (chunk.done) {
        break;
      }
      buffer += decoder.decode(chunk.value, { stream: true });
      buffer = drainFrames(buffer, frames);
    }
  } finally {
    await reader.cancel();
  }

  return frames;
}

/**
 * Pulls every complete frame out of the buffer and returns what is left.
 *
 * Its own function so the read loop stays flat: a frame is `event:` and `data:`
 * separated by a blank line, and a chunk can carry a fraction of one or three
 * of them.
 */
function drainFrames(buffer: string, into: SseRead[]): string {
  let rest = buffer;
  let split = rest.indexOf('\n\n');

  while (split !== -1) {
    const block = rest.slice(0, split);
    rest = rest.slice(split + 2);
    const event = /^event: (.+)$/m.exec(block)?.[1];
    const data = /^data: (.+)$/m.exec(block)?.[1];
    if (event !== undefined && data !== undefined) {
      into.push({ event, data: JSON.parse(data) as unknown });
    }
    split = rest.indexOf('\n\n');
  }

  return rest;
}
