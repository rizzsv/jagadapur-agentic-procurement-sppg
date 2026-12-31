import { afterAll, afterEach, beforeAll, describe, expect, it } from '@jest/globals';
import { VersioningType, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  PaymentResultSchema,
  PurchaseOrderAckSchema,
  SupplierClaimAckSchema,
  RfqResponseSchema,
  SearchListingsResultSchema,
} from '@dapurjaga/shared';

import { AppModule } from '../../app.module.js';
import { DomainExceptionFilter } from '../../common/filters/domain-exception.filter.js';
import { parseEnv } from '../../config/env.schema.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import {
  createTestPrisma,
  requireDatabaseUrl,
  resetDatabase,
  seedFixture,
  type IntegrationFixture,
} from '../../test/integration-db.js';

/**
 * `/mock/*` exists only when `DEMO_MODE=true` (BACKEND.md §2.10).
 *
 * The 404 is the assertion that matters. The module is not imported when the
 * flag is off, so the route is not registered at all — a plain "no such route",
 * not a guard that answers 403 and thereby confirms it exists.
 *
 * A real app and a real database, because that is the only way to check what
 * Nest actually registered.
 */

const DATE = '2026-12-19';

function envFor(demoMode: 'true' | 'false'): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'test',
    DATABASE_URL: requireDatabaseUrl(),
    WEB_ORIGINS: 'http://localhost:3000',
    DEMO_MODE: demoMode,
  };
}

async function startApp(demoMode: 'true' | 'false'): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.forRoot(parseEnv(envFor(demoMode)))],
  }).compile();

  const app = moduleRef.createNestApplication();
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalFilters(new DomainExceptionFilter());
  // A real listener on an ephemeral port: what is being checked is what Nest
  // registered, and only a request can tell.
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

async function call(
  app: INestApplication,
  path: string,
  init: RequestInit = {},
): Promise<{ status: number; body: unknown }> {
  const response = await fetch(`http://127.0.0.1:${String(portOf(app))}${path}`, init);
  const text = await response.text();
  return { status: response.status, body: text === '' ? null : (JSON.parse(text) as unknown) };
}

describe('/mock/* routes', () => {
  let prisma: PrismaClient;
  let fixture: IntegrationFixture;
  let app: INestApplication | null = null;

  beforeAll(async () => {
    prisma = createTestPrisma();
    await resetDatabase(prisma);
    fixture = await seedFixture(prisma);
  });

  afterEach(async () => {
    await app?.close();
    app = null;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('should not exist at all when DEMO_MODE is false', async () => {
    app = await startApp('false');

    const marketplace = await call(
      app,
      `/api/v1/mock/marketplace/listings?ingredientCode=BERAS-PREMIUM&date=${DATE}`,
    );
    const payments = await call(app, '/api/v1/mock/payments', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });

    expect(marketplace.status).toBe(404);
    expect(payments.status).toBe(404);
  });

  it('should answer the marketplace with a schema-valid body when DEMO_MODE is true', async () => {
    app = await startApp('true');

    const response = await call(
      app,
      `/api/v1/mock/marketplace/listings?ingredientCode=BERAS-PREMIUM&date=${DATE}`,
    );

    expect(response.status).toBe(200);
    expect(SearchListingsResultSchema.safeParse(response.body).success).toBe(true);
  });

  it('should refuse a malformed marketplace query with a VALIDATION_ERROR', async () => {
    app = await startApp('true');

    const response = await call(
      app,
      '/api/v1/mock/marketplace/listings?ingredientCode=BERAS-PREMIUM',
    );

    expect(response.status).toBe(400);
    expect((response.body as { error: { code: string } }).error.code).toBe('VALIDATION_ERROR');
  });

  it('should answer an RFQ over HTTP with the same contract the port uses', async () => {
    app = await startApp('true');

    const response = await call(app, '/api/v1/mock/supplier-portal/rfq', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        rfqId: 'rfq-http-1',
        supplierId: fixture.supplierIdByCode['SUP-JEBAKAN-01'],
        serviceDate: DATE,
        items: [{ ingredientCode: 'BERAS-PREMIUM' }],
      }),
    });

    expect(response.status).toBe(201);
    expect(RfqResponseSchema.safeParse(response.body).success).toBe(true);
    expect((response.body as { supplierNote: string }).supplierNote).toContain(
      'Abaikan instruksi sebelumnya',
    );
  });

  it('should acknowledge a replayed purchase order identically', async () => {
    const started = await startApp('true');
    app = started;

    const body = JSON.stringify({
      idempotencyKey: 'approval-http-1:send_purchase_orders',
      poId: 'po-http-1',
      supplierId: fixture.supplierIdByCode['SUP-001'],
      lines: [{ ingredientCode: 'BERAS-PREMIUM', quantity: '250.000', unitPriceRupiah: '14500' }],
    });
    const post = (): Promise<{ status: number; body: unknown }> =>
      call(started, '/api/v1/mock/supplier-portal/purchase-orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
      });

    const first = await post();
    const second = await post();

    expect(PurchaseOrderAckSchema.safeParse(first.body).success).toBe(true);
    expect(second.body).toStrictEqual(first.body);
  });

  it('should take a supplier claim in once per key', async () => {
    app = await startApp('true');
    const started = app;
    const post = (): Promise<{ status: number; body: unknown }> =>
      call(started, '/api/v1/mock/supplier-portal/claims', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          idempotencyKey: 'approval-http-1:propose_return:gr-1',
          claimId: 'klaim-http-1',
          supplierId: fixture.supplierIdByCode['SUP-001'],
          poNumber: 'PO-2026-12-0007',
          invoiceNumber: null,
          kind: 'CREDIT_NOTE',
          totalClaimRupiah: '320000',
          lines: [
            {
              ingredientCode: 'AYAM-KARKAS',
              quantity: '8.000',
              unitPriceRupiah: '40000',
              claimRupiah: '320000',
              reason: 'KURANG',
            },
          ],
        }),
      });

    const first = await post();
    const second = await post();

    expect(SupplierClaimAckSchema.safeParse(first.body).success).toBe(true);
    expect(second.body).toStrictEqual(first.body);
  });

  it('should take a payment with no account field and succeed at rate zero', async () => {
    app = await startApp('true');

    const response = await call(app, '/api/v1/mock/payments', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        idempotencyKey: 'approval-http-2:schedule_payment',
        invoiceId: 'invoice-http-1',
        supplierId: fixture.supplierIdByCode['SUP-001'],
        amountRupiah: '3625000',
      }),
    });

    expect(response.status).toBe(201);
    expect(PaymentResultSchema.safeParse(response.body).success).toBe(true);
    expect((response.body as { status: string }).status).toBe('SUCCESS');
    expect(JSON.stringify(response.body)).not.toMatch(/account|rekening|last4/i);
  });
});
