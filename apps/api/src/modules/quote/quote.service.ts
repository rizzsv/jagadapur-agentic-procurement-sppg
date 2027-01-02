import { Inject, Injectable } from '@nestjs/common';
import {
  parseQuantity,
  parseRupiah,
  wrapUntrusted,
  type RequestQuotesArgs,
  type RfqResponse,
} from '@dapurjaga/shared';

import { SUPPLIER_PORTAL_PORT, type SupplierPortalPort } from '../mock/domain/ports.js';
import type { ToolContext } from '../tools/domain/context.js';

import { jakartaCalendarDate } from './domain/rfq-day.js';
import {
  summarizeRfqDispatch,
  type RequestQuotesSummary,
  type SkippedIngredient,
  type SupplierRfqOutcome,
  type SupplierRfqStatus,
} from './domain/rfq-summary.js';
import {
  QuoteRepository,
  type IngredientRow,
  type RfqClaim,
  type SupplierCandidateRow,
} from './quote.repository.js';

/**
 * Sending RFQs and recording what comes back (F2, BACKEND.md §5).
 *
 * The limit of one RFQ per supplier per day is enforced by the database, not
 * by this service: `claimRfq` either claims the day or reports that someone
 * else has it. A check here would be a read-then-write that two concurrent runs
 * both pass.
 *
 * `recordQuoteResponse` is deliberately a separate, public method even though
 * the mock answers synchronously. A real portal would call back, and that
 * callback would land on exactly this method — so the day it exists, nothing
 * above here changes.
 */
@Injectable()
export class QuoteService {
  public constructor(
    private readonly repository: QuoteRepository,
    @Inject(SUPPLIER_PORTAL_PORT) private readonly portal: SupplierPortalPort,
  ) {}

  public async requestQuotes(
    args: RequestQuotesArgs,
    ctx: ToolContext,
  ): Promise<RequestQuotesSummary> {
    const rfqDate = jakartaCalendarDate(ctx.asOf);
    const { wanted, skippedIngredients } = await this.resolveIngredients(args.ingredientCodes);

    if (wanted.length === 0) {
      return summarizeRfqDispatch({
        rfqDate,
        ingredientCodes: args.ingredientCodes,
        skippedIngredients,
        unknownSupplierIds: [],
        outcomes: [],
      });
    }

    const candidates = await this.resolveSuppliers(args, ctx.sppgId);
    const unknownSupplierIds = (args.supplierIds ?? []).filter(
      (supplierId) => !candidates.some((candidate) => candidate.id === supplierId),
    );

    // One portal read per candidate, run together: the answers are independent
    // and a serial loop over twenty suppliers would be twenty round trips.
    const offeringSets = await Promise.all(
      candidates.map(async (supplier) => ({
        supplier,
        codes: new Set(
          (await this.portal.getOfferings(supplier.id)).offerings.map(
            (offering) => offering.ingredientCode,
          ),
        ),
      })),
    );

    const outcomes: SupplierRfqOutcome[] = [];
    for (const { supplier, codes } of offeringSets) {
      const items = wanted.filter((ingredient) => codes.has(ingredient.code));
      // Sequential on purpose: each iteration claims a day, and the point of
      // the claim is that it is decided one at a time.
      outcomes.push(await this.dispatchTo({ supplier, items, rfqDate, ctx }));
    }

    return summarizeRfqDispatch({
      rfqDate,
      ingredientCodes: args.ingredientCodes,
      skippedIngredients,
      unknownSupplierIds,
      outcomes,
    });
  }

  /**
   * Records a supplier's answer, the way an inbound webhook would.
   *
   * A silent supplier is recorded by recording nothing: its Quote rows stay
   * `REQUESTED`, which is what `collect_quotes` reports as still awaited.
   */
  public async recordQuoteResponse(request: {
    response: RfqResponse;
    claim: RfqClaim;
    ingredients: readonly IngredientRow[];
  }): Promise<SupplierRfqStatus> {
    const { response, claim } = request;
    const quoteIdByCode = new Map(
      request.ingredients
        .map((ingredient) => [ingredient.code, claim.quoteIdByIngredientId.get(ingredient.id)])
        .filter((entry): entry is [string, string] => entry[1] !== undefined),
    );

    if (response.outcome === 'NO_RESPONSE') {
      return 'AWAITING';
    }

    if (response.outcome === 'REJECTED') {
      await this.repository.recordRejection({
        quoteIds: [...quoteIdByCode.values()],
        supplierNote: response.supplierNote,
        receivedAt: new Date(response.respondedAt ?? Date.now()),
      });
      return 'REJECTED';
    }

    const receivedAt = new Date(response.respondedAt ?? Date.now());
    const lines = response.lines
      .map((line) => {
        const quoteId = quoteIdByCode.get(line.ingredientCode);
        if (quoteId === undefined) {
          return null;
        }
        return {
          quoteId,
          unitPriceRupiah: parseRupiah(line.unitPriceRupiah),
          quantityAvailableMilli: parseQuantity(line.quantityAvailable),
          validUntil: new Date(line.validUntil),
          supplierNote: response.supplierNote,
          receivedAt,
        };
      })
      .filter((line) => line !== null);

    await this.repository.recordOffers(lines);
    // An offer for nothing the kitchen asked about is no offer at all.
    return lines.length === 0 ? 'AWAITING' : 'RESPONDED';
  }

  /** Splits the requested codes into what can be asked for and what cannot. */
  private async resolveIngredients(codes: readonly string[]): Promise<{
    wanted: IngredientRow[];
    skippedIngredients: SkippedIngredient[];
  }> {
    const rows = await this.repository.findIngredientsByCodes(codes);
    const byCode = new Map(rows.map((row) => [row.code, row]));

    const skippedIngredients: SkippedIngredient[] = [];
    for (const code of codes) {
      const row = byCode.get(code);
      if (row === undefined) {
        skippedIngredients.push({ ingredientCode: code, reason: 'NOT_IN_CATALOG' });
      } else if (row.isProhibited) {
        // R4 is absolute and not waivable, so there is nothing to ask about.
        skippedIngredients.push({ ingredientCode: code, reason: 'PROHIBITED' });
      }
    }

    return { wanted: rows.filter((row) => !row.isProhibited), skippedIngredients };
  }

  private async resolveSuppliers(
    args: RequestQuotesArgs,
    sppgId: string,
  ): Promise<SupplierCandidateRow[]> {
    return args.supplierIds === undefined
      ? this.repository.findActiveSuppliers(sppgId)
      : this.repository.findSuppliersByIds(sppgId, args.supplierIds);
  }

  /** Claims the day for one supplier and sends it an RFQ, or reports why not. */
  private async dispatchTo(request: {
    supplier: SupplierCandidateRow;
    items: readonly IngredientRow[];
    rfqDate: string;
    ctx: ToolContext;
  }): Promise<SupplierRfqOutcome> {
    const { supplier, items, rfqDate, ctx } = request;
    const base = {
      supplierId: supplier.id,
      supplierCode: supplier.code,
      isLocal: supplier.isLocal,
    };

    if (items.length === 0) {
      return { ...base, status: 'NO_MATCHING_OFFERING', rfqId: null, quoteCount: 0 };
    }

    const claimRequest = {
      sppgId: ctx.sppgId,
      periodId: ctx.periodId,
      supplierId: supplier.id,
      calendarDate: rfqDate,
      // The run that asked, so `GET /agent-runs/:id/audit` can find the RFQs it
      // sent (T-34). Null when a script or a human called the tool.
      agentRunId: ctx.runId,
      supplierCode: supplier.code,
      askedAt: ctx.asOf,
      items: items.map((ingredient) => ({ ingredientId: ingredient.id, unit: ingredient.unit })),
    };
    // A day this run already claimed may still take commodities it has not
    // asked this supplier about; anything else is the limit doing its job.
    const claim =
      (await this.repository.claimRfq(claimRequest)) ??
      (await this.repository.continueRfq(claimRequest));

    if (claim === null) {
      return {
        ...base,
        status: 'RATE_LIMITED',
        rfqId: await this.repository.findClaimedRfqId(supplier.id, rfqDate),
        quoteCount: 0,
      };
    }

    const sent = items.filter((ingredient) => claim.quoteIdByIngredientId.has(ingredient.id));
    const response = await this.portal.receiveRfq({
      rfqId: claim.messageId,
      supplierId: supplier.id,
      serviceDate: rfqDate,
      items: sent.map((ingredient) => ({ ingredientCode: ingredient.code })),
    });

    const status = await this.recordQuoteResponse({ response, claim, ingredients: sent });
    const portalAnswer =
      status === 'RESPONDED' ? null : wrapUntrusted('jawaban_portal', response.supplierNote);

    return {
      ...base,
      status,
      ...(portalAnswer === null ? {} : { portalAnswer }),
      rfqId: claim.rfqId,
      quoteCount: claim.quoteIdByIngredientId.size,
    };
  }
}
