import { describe, expect, it } from '@jest/globals';
import type { GetOfferingsResult, RfqResponse } from '@dapurjaga/shared';

import type { SupplierPortalPort } from '../mock/domain/ports.js';
import type { ToolContext } from '../tools/domain/context.js';

import type { IngredientRow, QuoteRepository, SupplierCandidateRow } from './quote.repository.js';
import { QuoteService } from './quote.service.js';

/**
 * The service against fakes: no database, no mock services, no seed.
 *
 * What is under test is the decision-making — who gets asked, what a reported
 * outcome means, what happens when the day is already claimed. The limit
 * itself is a database constraint and is tested against Postgres in
 * `quote.int-spec.ts`; a fake cannot prove a race.
 */

const CTX: ToolContext = {
  sppgId: 'sppg-melati',
  periodId: 'period-4',
  asOf: new Date('2026-12-19T03:00:00.000Z'),
  ruleConfigVersion: 1,
  runId: null,
};

const RICE: IngredientRow = {
  id: 'ing-beras',
  code: 'BERAS-PREMIUM',
  unit: 'KG',
  isProhibited: false,
};
const MINYAKITA: IngredientRow = {
  id: 'ing-minyakita',
  code: 'MINYAKITA-1L',
  unit: 'LITER',
  isProhibited: true,
};

const SUPPLIERS: SupplierCandidateRow[] = [
  { id: 'sup-1', code: 'SUP-001', isLocal: true },
  { id: 'sup-2', code: 'SUP-002', isLocal: false },
];

interface World {
  suppliers: SupplierCandidateRow[];
  ingredients: IngredientRow[];
  /** Supplier ids whose day is already claimed. */
  claimed: Set<string>;
  /** What each supplier answers, keyed by supplier id. */
  answers: Record<string, RfqResponse['outcome']>;
  offeringsBySupplierId: Record<string, string[]>;
}

function emptyWorld(): World {
  return {
    suppliers: SUPPLIERS,
    ingredients: [RICE],
    claimed: new Set(),
    answers: {},
    offeringsBySupplierId: { 'sup-1': ['BERAS-PREMIUM'], 'sup-2': ['BERAS-PREMIUM'] },
  };
}

function fakeRepository(world: World): QuoteRepository {
  const recorded: { offers: number; rejections: number } = { offers: 0, rejections: 0 };
  return {
    recorded,
    findActiveSuppliers: () => Promise.resolve(world.suppliers),
    findSuppliersByIds: (_sppgId: string, ids: readonly string[]) =>
      Promise.resolve(world.suppliers.filter((row) => ids.includes(row.id))),
    findIngredientsByCodes: (codes: readonly string[]) =>
      Promise.resolve(world.ingredients.filter((row) => codes.includes(row.code))),
    claimRfq: (request: { supplierId: string; items: readonly { ingredientId: string }[] }) => {
      if (world.claimed.has(request.supplierId)) {
        return Promise.resolve(null);
      }
      world.claimed.add(request.supplierId);
      return Promise.resolve({
        rfqId: `rfq-${request.supplierId}`,
        messageId: `rfq-${request.supplierId}`,
        quoteIdByIngredientId: new Map(
          request.items.map((item) => [item.ingredientId, `quote-${item.ingredientId}`]),
        ),
      });
    },
    // The day is somebody else's here; continuing one's own RFQ is proved against
    // Postgres in `quote.int-spec.ts`, where the row that decides it is real.
    continueRfq: () => Promise.resolve(null),
    findClaimedRfqId: (supplierId: string) => Promise.resolve(`rfq-${supplierId}`),
    recordOffers: (lines: readonly unknown[]) => {
      recorded.offers += lines.length;
      return Promise.resolve(lines.length);
    },
    recordRejection: (request: { quoteIds: readonly string[] }) => {
      recorded.rejections += request.quoteIds.length;
      return Promise.resolve(request.quoteIds.length);
    },
  } as unknown as QuoteRepository;
}

function fakePortal(world: World): SupplierPortalPort {
  return {
    findSellers: () => Promise.reject(new Error('Tidak dipakai saat mengirim RFQ.')),
    getOfferings: (supplierId: string) =>
      Promise.resolve({
        supplierId,
        supplierCode: supplierId,
        offeringCount: 0,
        offerings: (world.offeringsBySupplierId[supplierId] ?? []).map((ingredientCode) => ({
          ingredientCode,
          name: ingredientCode,
          unit: 'KG' as const,
          channel: 'LOKAPASAR' as const,
          indicativeUnitPriceRupiah: '14500',
        })),
      } satisfies GetOfferingsResult),
    receiveRfq: (request: { rfqId: string; supplierId: string; serviceDate: string }) => {
      const outcome = world.answers[request.supplierId] ?? 'OFFERED';
      return Promise.resolve({
        rfqId: request.rfqId,
        supplierId: request.supplierId,
        supplierCode: request.supplierId,
        serviceDate: request.serviceDate,
        outcome,
        supplierNote: null,
        respondedAt: outcome === 'NO_RESPONSE' ? null : '2026-12-19T03:00:00.000Z',
        lines:
          outcome === 'OFFERED'
            ? [
                {
                  ingredientCode: 'BERAS-PREMIUM',
                  unit: 'KG' as const,
                  unitPriceRupiah: '14500',
                  quantityAvailable: '250.000',
                  validUntil: '2026-12-22T03:00:00.000Z',
                },
              ]
            : [],
      } satisfies RfqResponse);
    },
    receivePurchaseOrder: () => {
      throw new Error('tidak dipakai di tes ini');
    },
    receiveClaim: () => {
      throw new Error('tidak dipakai di tes ini');
    },
  };
}

function serviceWith(world: World): QuoteService {
  return new QuoteService(fakeRepository(world), fakePortal(world));
}

describe('requestQuotes', () => {
  it('should count what came back per supplier', async () => {
    const world = emptyWorld();
    world.answers = { 'sup-2': 'REJECTED' };

    const summary = await serviceWith(world).requestQuotes(
      { ingredientCodes: ['BERAS-PREMIUM'] },
      CTX,
    );

    expect(summary.supplierCount).toBe(2);
    expect(summary.contactedCount).toBe(2);
    expect(summary.respondedCount).toBe(1);
    expect(summary.rejectedCount).toBe(1);
    expect(summary.awaitingCount).toBe(0);
    expect(summary.rfqDate).toBe('2026-12-19');
  });

  it('should report a supplier already asked today as RATE_LIMITED, not an error', async () => {
    const world = emptyWorld();
    world.claimed.add('sup-1');

    const summary = await serviceWith(world).requestQuotes(
      { ingredientCodes: ['BERAS-PREMIUM'] },
      CTX,
    );

    const limited = summary.suppliers.filter((entry) => entry.status === 'RATE_LIMITED');
    expect(limited).toHaveLength(1);
    expect(limited[0]?.supplierId).toBe('sup-1');
    // The RFQ that already claimed the day is reported, so a run can find it.
    expect(limited[0]?.rfqId).toBe('rfq-sup-1');
    expect(summary.rateLimitedCount).toBe(1);
    // Rate limited is not contacted: nothing was sent.
    expect(summary.contactedCount).toBe(1);
  });

  it('should leave a silent supplier awaited rather than recording anything', async () => {
    const world = emptyWorld();
    world.answers = { 'sup-1': 'NO_RESPONSE', 'sup-2': 'NO_RESPONSE' };

    const summary = await serviceWith(world).requestQuotes(
      { ingredientCodes: ['BERAS-PREMIUM'] },
      CTX,
    );

    expect(summary.awaitingCount).toBe(2);
    expect(summary.respondedCount).toBe(0);
    expect(summary.suppliers.every((entry) => entry.status === 'AWAITING')).toBe(true);
  });

  it('should never ask about a prohibited commodity', async () => {
    const world = { ...emptyWorld(), ingredients: [MINYAKITA] };

    const summary = await serviceWith(world).requestQuotes(
      { ingredientCodes: ['MINYAKITA-1L'] },
      CTX,
    );

    expect(summary.skippedIngredients).toStrictEqual([
      { ingredientCode: 'MINYAKITA-1L', reason: 'PROHIBITED' },
    ]);
    expect(summary.supplierCount).toBe(0);
  });

  it('should report a commodity the catalogue does not have', async () => {
    const summary = await serviceWith(emptyWorld()).requestQuotes(
      { ingredientCodes: ['BERAS-PREMIUM', 'TIDAK-ADA'] },
      CTX,
    );

    expect(summary.skippedIngredients).toStrictEqual([
      { ingredientCode: 'TIDAK-ADA', reason: 'NOT_IN_CATALOG' },
    ]);
    expect(summary.supplierCount).toBe(2);
  });

  it('should skip a supplier that sells none of the commodities asked about', async () => {
    const world = emptyWorld();
    world.offeringsBySupplierId = { 'sup-1': ['BERAS-PREMIUM'], 'sup-2': [] };

    const summary = await serviceWith(world).requestQuotes(
      { ingredientCodes: ['BERAS-PREMIUM'] },
      CTX,
    );

    expect(summary.suppliers.find((entry) => entry.supplierId === 'sup-2')?.status).toBe(
      'NO_MATCHING_OFFERING',
    );
    expect(summary.contactedCount).toBe(1);
  });

  it('should report a supplier id that is not this kitchen', async () => {
    const summary = await serviceWith(emptyWorld()).requestQuotes(
      { ingredientCodes: ['BERAS-PREMIUM'], supplierIds: ['sup-1', 'sup-asing'] },
      CTX,
    );

    expect(summary.unknownSupplierIds).toStrictEqual(['sup-asing']);
    expect(summary.supplierCount).toBe(1);
  });

  it('should return no price anywhere in its result', async () => {
    const summary = await serviceWith(emptyWorld()).requestQuotes(
      { ingredientCodes: ['BERAS-PREMIUM'] },
      CTX,
    );

    expect(JSON.stringify(summary)).not.toMatch(/rupiah|harga|price/i);
  });
});
