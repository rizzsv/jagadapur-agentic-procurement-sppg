import { Injectable } from '@nestjs/common';

import {
  GetOfferingsResultSchema,
  PurchaseOrderAckSchema,
  ReceivePurchaseOrderRequestSchema,
  ReceiveSupplierClaimRequestSchema,
  RfqRequestSchema,
  RfqResponseSchema,
  serializeQuantity,
  serializeRupiah,
  SupplierClaimAckSchema,
  type GetOfferingsResult,
  type PurchaseOrderAck,
  type ReceivePurchaseOrderRequest,
  type ReceiveSupplierClaimRequest,
  type RfqLineOffer,
  type RfqRequest,
  type RfqResponse,
  type SupplierClaimAck,
  type SupplierOffering,
} from '@dapurjaga/shared';

import { deriveQuantityMilli } from './domain/pricing.js';
import { anchorSupplierCode, sellsIngredient } from './domain/offerings.js';
import type { SellersRequest, SupplierPortalPort } from './domain/ports.js';
import { decideRfqOutcome, deriveValidUntil } from './domain/rfq-behaviour.js';
import { findScenario } from './fixtures/scenarios.js';
import { MockPriceService } from './mock-price.service.js';
import { MockRuntime } from './mock-runtime.js';
import { MockRepository, type MockIngredientRow, type MockSupplierRow } from './mock.repository.js';

/**
 * The mock supplier portal (ARCHITECTURE.md §1, BACKEND.md §4).
 *
 * Answers what a real portal would: what a supplier sells, what it says to an
 * RFQ, and whether it received a purchase order or a claim.
 *
 * `receiveRfq` answers synchronously. A real portal would call back, and the
 * quote module records the answer through the same path a webhook would use —
 * so when a callback does arrive one day, nothing above this has to change.
 *
 * `receivePurchaseOrder` and `receiveClaim` are idempotent by key and return the
 * *same* object on a replay, timestamp included. An acknowledgement that differed on the second
 * call would mean the caller could not tell a retry from a second order, which
 * is the whole point of the key (BACKEND.md §3).
 */
@Injectable()
export class MockSupplierPortalService implements SupplierPortalPort {
  public constructor(
    private readonly repository: MockRepository,
    private readonly prices: MockPriceService,
    private readonly runtime: MockRuntime,
  ) {}

  /**
   * What this supplier sells.
   *
   * `list_suppliers` filters on this, which is what closes assumption #3 of
   * T-27: before, "sells this commodity" could only mean "has already quoted
   * for it", so a supplier nobody had asked yet was invisible to the tool that
   * exists to find suppliers to ask.
   */
  public async getOfferings(supplierId: string): Promise<GetOfferingsResult> {
    const supplier = await this.repository.findActiveSupplierById(supplierId);
    if (supplier === null) {
      return GetOfferingsResultSchema.parse({
        supplierId,
        supplierCode: 'TIDAK-DIKENAL',
        offeringCount: 0,
        offerings: [],
      });
    }

    const [catalogue, suppliers] = await Promise.all([
      this.repository.findIngredients(),
      this.repository.findActiveSuppliers(),
    ]);
    const supplierCodes = suppliers.map((row) => row.code);
    const serviceDate = toServiceDate(this.runtime.now());

    const carried = catalogue.filter((ingredient) =>
      carries(supplier.code, ingredient, supplierCodes),
    );

    const offerings = await Promise.all(
      carried.map((ingredient) => this.toOffering({ supplier, ingredient, serviceDate })),
    );

    return GetOfferingsResultSchema.parse({
      supplierId: supplier.id,
      supplierCode: supplier.code,
      offeringCount: offerings.length,
      offerings,
    });
  }

  /**
   * The same answer as `getOfferings`, for many suppliers and commodities at
   * once and without pricing anything (KAN-43 decision 5).
   *
   * R3 only asks who sells what. Reading that off `getOfferings` priced every
   * supplier's whole catalogue once per commodity, which is where the 47
   * seconds of a live `check_compliance` went.
   */
  public async findSellers(request: SellersRequest): Promise<Map<string, string[]>> {
    const [catalogue, suppliers] = await Promise.all([
      this.repository.findIngredients(request.ingredientCodes),
      this.repository.findActiveSuppliers(),
    ]);
    const supplierCodes = suppliers.map((row) => row.code);
    const asked = suppliers.filter((supplier) => request.supplierIds.includes(supplier.id));

    return new Map(
      catalogue.map((ingredient) => [
        ingredient.code,
        asked
          .filter((supplier) => carries(supplier.code, ingredient, supplierCodes))
          .map((supplier) => supplier.id),
      ]),
    );
  }

  public async receiveRfq(request: RfqRequest): Promise<RfqResponse> {
    const parsed = RfqRequestSchema.parse(request);

    const remembered = this.runtime.state.findRfqResponse(parsed.rfqId);
    if (remembered !== undefined) {
      return remembered;
    }

    const supplier = await this.repository.findActiveSupplierById(parsed.supplierId);
    if (supplier === null) {
      return this.runtime.state.rememberRfqResponse(
        RfqResponseSchema.parse({
          rfqId: parsed.rfqId,
          supplierId: parsed.supplierId,
          supplierCode: 'TIDAK-DIKENAL',
          serviceDate: parsed.serviceDate,
          outcome: 'NO_RESPONSE',
          supplierNote: null,
          respondedAt: null,
          lines: [],
        }),
      );
    }

    const scenario = findScenario(supplier.code);
    const outcome = decideRfqOutcome({
      supplierCode: supplier.code,
      serviceDate: parsed.serviceDate,
      forcedBehaviour: scenario?.rfqBehaviour ?? null,
    });

    const respondedAt = outcome === 'NO_RESPONSE' ? null : this.runtime.now();
    const lines =
      outcome === 'OFFERED' && respondedAt !== null
        ? await this.offerLines({ supplier, request: parsed, respondedAt })
        : [];

    return this.runtime.state.rememberRfqResponse(
      RfqResponseSchema.parse({
        rfqId: parsed.rfqId,
        supplierId: supplier.id,
        supplierCode: supplier.code,
        serviceDate: parsed.serviceDate,
        outcome,
        // A silent supplier says nothing at all, note included.
        supplierNote: outcome === 'NO_RESPONSE' ? null : (scenario?.supplierNote ?? null),
        respondedAt: respondedAt?.toISOString() ?? null,
        lines,
      }),
    );
  }

  public async receivePurchaseOrder(
    request: ReceivePurchaseOrderRequest,
  ): Promise<PurchaseOrderAck> {
    const parsed = ReceivePurchaseOrderRequestSchema.parse(request);

    const remembered = this.runtime.state.findPurchaseOrderAck(parsed.idempotencyKey);
    if (remembered !== undefined) {
      return remembered;
    }

    const supplier = await this.repository.findActiveSupplierById(parsed.supplierId);
    const supplierCode = supplier?.code ?? 'TIDAK-DIKENAL';

    return this.runtime.state.rememberPurchaseOrderAck(
      PurchaseOrderAckSchema.parse({
        idempotencyKey: parsed.idempotencyKey,
        poId: parsed.poId,
        supplierId: parsed.supplierId,
        supplierCode,
        confirmationNumber: `ACK-${String(this.runtime.state.nextSequence()).padStart(6, '0')}`,
        acceptedLineCount: parsed.lines.length,
        acknowledgedAt: this.runtime.now().toISOString(),
        supplierNote: findScenario(supplierCode)?.supplierNote ?? null,
      }),
    );
  }

  /** Takes a claim in. Receiving it is not agreeing with it (T-49). */
  public async receiveClaim(request: ReceiveSupplierClaimRequest): Promise<SupplierClaimAck> {
    const parsed = ReceiveSupplierClaimRequestSchema.parse(request);

    const remembered = this.runtime.state.findSupplierClaimAck(parsed.idempotencyKey);
    if (remembered !== undefined) {
      return remembered;
    }

    const supplier = await this.repository.findActiveSupplierById(parsed.supplierId);
    const supplierCode = supplier?.code ?? 'TIDAK-DIKENAL';

    return this.runtime.state.rememberSupplierClaimAck(
      SupplierClaimAckSchema.parse({
        idempotencyKey: parsed.idempotencyKey,
        claimId: parsed.claimId,
        supplierId: parsed.supplierId,
        supplierCode,
        claimNumber: `KLM-${String(this.runtime.state.nextSequence()).padStart(6, '0')}`,
        acceptedLineCount: parsed.lines.length,
        acknowledgedAt: this.runtime.now().toISOString(),
        supplierNote: findScenario(supplierCode)?.supplierNote ?? null,
      }),
    );
  }

  private async toOffering(request: {
    supplier: MockSupplierRow;
    ingredient: MockIngredientRow;
    serviceDate: string;
  }): Promise<SupplierOffering> {
    const { ingredient } = request;
    const unitPriceRupiah = await this.prices.unitPriceRupiah({
      supplier: request.supplier,
      ingredient,
      serviceDate: request.serviceDate,
      at: new Date(`${request.serviceDate}T00:00:00.000Z`),
    });

    return {
      ingredientCode: ingredient.code,
      name: ingredient.name,
      unit: ingredient.unit,
      channel: ingredient.isPortalMandatory ? 'PORTAL_WAJIB' : 'LOKAPASAR',
      indicativeUnitPriceRupiah: serializeRupiah(unitPriceRupiah),
    };
  }

  /**
   * One offer line per commodity the supplier actually carries. A commodity it
   * does not sell, or one R4 prohibits, is simply absent from the answer: a
   * supplier quoting a banned commodity would be a scenario of its own, and
   * this is not it.
   */
  private async offerLines(context: {
    supplier: MockSupplierRow;
    request: RfqRequest;
    respondedAt: Date;
  }): Promise<RfqLineOffer[]> {
    const codes = context.request.items.map((item) => item.ingredientCode);
    const [catalogue, suppliers] = await Promise.all([
      this.repository.findIngredients(codes),
      this.repository.findActiveSuppliers(),
    ]);
    const supplierCodes = suppliers.map((row) => row.code);
    const carried = catalogue.filter((ingredient) =>
      carries(context.supplier.code, ingredient, supplierCodes),
    );

    return Promise.all(carried.map((ingredient) => this.toOfferLine({ ...context, ingredient })));
  }

  private async toOfferLine(context: {
    supplier: MockSupplierRow;
    ingredient: MockIngredientRow;
    request: RfqRequest;
    respondedAt: Date;
  }): Promise<RfqLineOffer> {
    const { supplier, ingredient, request } = context;
    const parts = [supplier.code, ingredient.code, request.serviceDate];
    const unitPriceRupiah = await this.prices.unitPriceRupiah({
      supplier,
      ingredient,
      serviceDate: request.serviceDate,
      at: new Date(`${request.serviceDate}T00:00:00.000Z`),
    });

    return {
      ingredientCode: ingredient.code,
      unit: ingredient.unit,
      unitPriceRupiah: serializeRupiah(unitPriceRupiah),
      quantityAvailable: serializeQuantity(deriveQuantityMilli(parts, ingredient.unit)),
      validUntil: deriveValidUntil(parts, context.respondedAt).toISOString(),
    };
  }
}

/** Whether a supplier carries a commodity it is allowed to sell (R4). */
function carries(
  supplierCode: string,
  ingredient: MockIngredientRow,
  supplierCodes: readonly string[],
): boolean {
  return (
    !ingredient.isProhibited &&
    sellsIngredient({
      supplierCode,
      ingredientCode: ingredient.code,
      anchorSupplierCode: anchorSupplierCode(ingredient.code, supplierCodes),
      carriesWholeCatalogue: findScenario(supplierCode) !== undefined,
    })
  );
}

/** A clock reading as the `YYYY-MM-DD` the contracts use. */
function toServiceDate(at: Date): string {
  return at.toISOString().slice(0, 10);
}
