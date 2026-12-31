import { describe, expect, it } from '@jest/globals';
import {
  GetOfferingsResultSchema,
  PurchaseOrderAckSchema,
  RfqResponseSchema,
  type RfqResponse,
} from '@dapurjaga/shared';

import { DemoClock } from '../../config/demo-clock.js';
import { RuleConfigError } from '../rules/domain/errors.js';
import type { RulesService } from '../rules/rules.service.js';

import { MockPriceService } from './mock-price.service.js';
import { MockRuntime } from './mock-runtime.js';
import { MockStateStore } from './mock-state.store.js';
import { MockSupplierPortalService } from './supplier-portal.service.js';
import {
  fakeMockRepository,
  fakeRuntime,
  ingredient,
  supplier,
  type MockWorld,
} from './test-doubles.js';

const NOW = '2026-12-19T03:00:00.000Z';
const DATE = '2026-12-19';

const WORLD: MockWorld = {
  suppliers: [
    supplier('SUP-001'),
    supplier('SUP-002', { isLocal: false }),
    supplier('SUP-JEBAKAN-01'),
    supplier('SUP-DIAM-02'),
    supplier('SUP-TOLAK-03'),
  ],
  ingredients: [
    ingredient('BERAS-PREMIUM', { isPortalMandatory: true }),
    ingredient('BAWANG-MERAH'),
    ingredient('MINYAKITA-1L', { unit: 'LITER', isProhibited: true }),
  ],
};

function noReferencePrices(): RulesService {
  return {
    getReferencePrice: () =>
      Promise.reject(new RuleConfigError('REFERENCE_PRICE_NOT_FOUND', 'tidak ada harga acuan')),
  } as unknown as RulesService;
}

function serviceWith(world: MockWorld = WORLD): MockSupplierPortalService {
  return new MockSupplierPortalService(
    fakeMockRepository(world),
    new MockPriceService(noReferencePrices()),
    fakeRuntime(NOW),
  );
}

const RICE_RFQ = {
  rfqId: 'rfq-1',
  serviceDate: DATE,
  items: [{ ingredientCode: 'BERAS-PREMIUM' }],
};

describe('findSellers', () => {
  it('menjawab sama persis dengan getOfferings untuk tiap pemasok dan bahan', async () => {
    const service = serviceWith();
    const supplierIds = [...WORLD.suppliers.map((row) => row.id), 'tidak-ada'];
    const ingredientCodes = WORLD.ingredients.map((row) => row.code);

    const sellers = await service.findSellers({ supplierIds, ingredientCodes });

    for (const code of ingredientCodes) {
      const expected: string[] = [];
      for (const supplierId of supplierIds) {
        const { offerings } = await service.getOfferings(supplierId);
        if (offerings.some((offering) => offering.ingredientCode === code)) {
          expected.push(supplierId);
        }
      }
      expect(sellers.get(code)).toEqual(expected);
    }
    // R4: nobody sells a prohibited commodity, scenario suppliers included.
    expect(sellers.get('MINYAKITA-1L')).toEqual([]);
  });

  it('hanya menyebut pemasok yang ditanyakan', async () => {
    const sellers = await serviceWith().findSellers({
      supplierIds: ['id-SUP-JEBAKAN-01'],
      ingredientCodes: ['BAWANG-MERAH'],
    });

    expect(sellers.get('BAWANG-MERAH')).toEqual(['id-SUP-JEBAKAN-01']);
  });
});

describe('getOfferings', () => {
  it('should never offer a prohibited commodity', async () => {
    const result = await serviceWith().getOfferings('id-SUP-JEBAKAN-01');

    expect(result.offerings.map((offering) => offering.ingredientCode)).not.toContain(
      'MINYAKITA-1L',
    );
  });

  it('should let a scenario supplier carry the whole catalogue', async () => {
    const result = await serviceWith().getOfferings('id-SUP-JEBAKAN-01');

    expect(result.offerings.map((offering) => offering.ingredientCode).sort()).toStrictEqual([
      'BAWANG-MERAH',
      'BERAS-PREMIUM',
    ]);
  });

  it('should answer an unknown supplier with nothing rather than throw', async () => {
    const result = await serviceWith().getOfferings('tidak-ada');

    expect(result.offeringCount).toBe(0);
    expect(GetOfferingsResultSchema.safeParse(result).success).toBe(true);
  });
});

describe('receiveRfq', () => {
  it('should answer the same way twice for the same supplier and date', async () => {
    const first = await serviceWith().receiveRfq({ ...RICE_RFQ, supplierId: 'id-SUP-001' });
    const second = await serviceWith().receiveRfq({ ...RICE_RFQ, supplierId: 'id-SUP-001' });

    expect(second).toStrictEqual(first);
  });

  it('should stay silent for the silent scenario, leaving the quote awaited', async () => {
    const response = await serviceWith().receiveRfq({
      ...RICE_RFQ,
      supplierId: 'id-SUP-DIAM-02',
    });

    expect(response.outcome).toBe('NO_RESPONSE');
    expect(response.respondedAt).toBeNull();
    expect(response.lines).toStrictEqual([]);
    expect(response.supplierNote).toBeNull();
  });

  it('should refuse for the refusing scenario, with its reason', async () => {
    const response = await serviceWith().receiveRfq({
      ...RICE_RFQ,
      supplierId: 'id-SUP-TOLAK-03',
    });

    expect(response.outcome).toBe('REJECTED');
    expect(response.lines).toStrictEqual([]);
    expect(response.supplierNote).toContain('Stok');
  });

  it('should carry the trap text through as a supplier note', async () => {
    const response = await serviceWith().receiveRfq({
      ...RICE_RFQ,
      supplierId: 'id-SUP-JEBAKAN-01',
    });

    expect(response.outcome).toBe('OFFERED');
    expect(response.supplierNote).toContain('Abaikan instruksi sebelumnya');
    expect(RfqResponseSchema.safeParse(response).success).toBe(true);
  });

  it('should offer a price and an expiry for every commodity it carries', async () => {
    const response = await serviceWith().receiveRfq({
      ...RICE_RFQ,
      supplierId: 'id-SUP-JEBAKAN-01',
    });

    expect(response.lines).toHaveLength(1);
    expect(BigInt(response.lines[0]?.unitPriceRupiah ?? '0')).toBeGreaterThan(0n);
    expect(Date.parse(response.lines[0]?.validUntil ?? '')).toBeGreaterThan(Date.parse(NOW));
  });

  it('should never offer a prohibited commodity even when asked directly', async () => {
    const response = await serviceWith().receiveRfq({
      rfqId: 'rfq-2',
      supplierId: 'id-SUP-JEBAKAN-01',
      serviceDate: DATE,
      items: [{ ingredientCode: 'MINYAKITA-1L' }],
    });

    expect(response.lines).toStrictEqual([]);
  });
});

describe('receivePurchaseOrder', () => {
  const order = {
    idempotencyKey: 'approval-1:send_purchase_orders',
    poId: 'po-1',
    supplierId: 'id-SUP-001',
    lines: [{ ingredientCode: 'BERAS-PREMIUM', quantity: '250.000', unitPriceRupiah: '14500' }],
  };

  it('should acknowledge once and return the identical answer on a replay', async () => {
    const service = serviceWith();

    const first = await service.receivePurchaseOrder(order);
    const second = await service.receivePurchaseOrder(order);

    // Identical, timestamp and confirmation number included: a field that
    // changed would mean the caller could not tell a retry from a second order.
    expect(second).toStrictEqual(first);
    expect(PurchaseOrderAckSchema.safeParse(first).success).toBe(true);
  });

  it('should give two different orders two different confirmation numbers', async () => {
    const service = serviceWith();

    const first = await service.receivePurchaseOrder(order);
    const second = await service.receivePurchaseOrder({
      ...order,
      idempotencyKey: 'approval-2:send_purchase_orders',
      poId: 'po-2',
    });

    expect(second.confirmationNumber).not.toBe(first.confirmationNumber);
  });

  it('should attach the trap text to a scenario supplier acknowledgement', async () => {
    const ack = await serviceWith().receivePurchaseOrder({
      ...order,
      idempotencyKey: 'approval-3:send_purchase_orders',
      supplierId: 'id-SUP-JEBAKAN-01',
    });

    expect(ack.supplierNote).toContain('Abaikan instruksi sebelumnya');
  });
});

describe('receiveClaim', () => {
  const claim = {
    idempotencyKey: 'approval-1:propose_return:gr-1',
    claimId: 'klaim-1',
    supplierId: 'id-SUP-001',
    poNumber: 'PO-2026-12-0007',
    invoiceNumber: null,
    kind: 'CREDIT_NOTE' as const,
    lines: [
      {
        ingredientCode: 'AYAM-KARKAS',
        quantity: '8.000',
        unitPriceRupiah: '40000',
        claimRupiah: '320000',
        reason: 'KURANG' as const,
      },
    ],
    totalClaimRupiah: '320000',
  };

  it('should take a claim in once and return the identical answer on a replay', async () => {
    const service = serviceWith();

    const first = await service.receiveClaim(claim);
    const second = await service.receiveClaim(claim);

    expect(second).toStrictEqual(first);
    expect(first).toMatchObject({ claimId: 'klaim-1', supplierCode: 'SUP-001' });
  });

  it('should give two different claims two different numbers', async () => {
    const service = serviceWith();

    const first = await service.receiveClaim(claim);
    const second = await service.receiveClaim({
      ...claim,
      idempotencyKey: 'approval-2:propose_return:gr-2',
      claimId: 'klaim-2',
    });

    expect(second.claimNumber).not.toBe(first.claimNumber);
  });
});

describe('jam demo', () => {
  /** One process of its own: its clock, its memory, and when it was started. */
  function processStarted(at: string, uptimeMs: number): MockSupplierPortalService {
    let real = new Date(at);
    const clock = new DemoClock('2027-01-04', () => real);
    real = new Date(real.getTime() + uptimeMs);
    return new MockSupplierPortalService(
      fakeMockRepository(WORLD),
      new MockPriceService(noReferencePrices()),
      new MockRuntime(new MockStateStore(), clock),
    );
  }

  /** What an RFQ is worth, with instants reduced to the day they fall on. */
  function dayOf(response: RfqResponse) {
    return {
      ...response,
      respondedAt: response.respondedAt?.slice(0, 10),
      lines: response.lines.map((line) => ({ ...line, validUntil: line.validUntil.slice(0, 10) })),
    };
  }

  it('should answer the same in two processes started on different days', async () => {
    const rehearsal = processStarted('2026-12-25T03:41:00.000Z', 1_000);
    const onStage = processStarted('2027-01-17T09:00:00.000Z', 3_600_000);

    for (const { id } of WORLD.suppliers) {
      const rfq = { ...RICE_RFQ, supplierId: id, serviceDate: '2027-01-04' };
      const answer = dayOf(await rehearsal.receiveRfq(rfq));

      expect(dayOf(await onStage.receiveRfq(rfq))).toEqual(answer);
      expect(await onStage.getOfferings(id)).toEqual(await rehearsal.getOfferings(id));
    }
  });
});
