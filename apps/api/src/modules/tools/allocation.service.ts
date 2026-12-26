import { Injectable } from '@nestjs/common';
import {
  allocateSuppliersTool,
  buildFunctionDeclaration,
  ALLOCATION_REASON_LIMIT,
  parseQuantity,
  serializeQuantity,
  serializeRupiah,
  type AgentPhase,
  type AllocateSuppliersArgs,
  type AllocateSuppliersSummary,
  type PurchaseChannel,
  type PurchaseOrderLine,
  type ToolFunctionDeclaration,
} from '@dapurjaga/shared';

import {
  allocate,
  toAllocationParams,
  type AllocationLine,
  type AllocationOffer,
  type AllocationRequirement,
  type AllocationResult,
} from '../allocation/domain/index.js';
import { findMatchingLabel } from '../rules/domain/compliance/index.js';
import { RuleConfigError } from '../rules/domain/errors.js';
import type { RuleParams } from '../rules/domain/rule-params.js';
import { RulesService } from '../rules/rules.service.js';

import { AllocationRepository, type DraftOrderInput } from './allocation.repository.js';
import { recordedAtOf, type ToolContext } from './domain/context.js';
import { ToolError } from './domain/errors.js';
import { MenuItemsSchema } from './domain/menu-item.js';
import { findUncoveredIngredients, quotesIncompleteError } from './domain/quote-coverage.js';
import { isActionableQuote } from './domain/quotes.js';
import { computeRequirements, type RequirementLine } from './domain/requirements.js';
import { toServiceDate } from './domain/result.js';
import { defineTool, type ToolRegistryEntry } from './tool-registry.js';
import { ToolsRepository, type QuoteRow } from './tools.repository.js';

/**
 * The loader behind `allocate_suppliers` (T-31, AI_AGENT.md §3, tool 9).
 *
 * Everything impure happens here and nothing happens here that the solver could
 * do: it reads the requirements and the quotes, resolves the HET/HAP ceiling
 * for each commodity, hands the lot to `allocate` as one plain object, and
 * writes the plan back as draft purchase orders. The solver then has no reason
 * to query anything, which is what makes an allocation replayable
 * (ARCHITECTURE.md §6).
 *
 * **No second query.** The requirements come from the same repository methods
 * and the same pure `computeRequirements` that `compute_requirements` uses, and
 * the offers from the same `findQuotes` and the same `isActionableQuote` that
 * `collect_quotes` uses. Two readings of "what do we need" or "which prices may
 * we still act on" would be two answers for the agent to choose between.
 *
 * The rule parameters come from `ctx.ruleConfigVersion`, never "the latest":
 * a run that started on version 1 plans against version 1 even after version 2
 * goes live, so the draft and the rule check that judges it use one set of
 * numbers (ADR-008).
 */
@Injectable()
export class AllocationService {
  public constructor(
    private readonly repository: ToolsRepository,
    private readonly drafts: AllocationRepository,
    private readonly rules: RulesService,
  ) {}

  /**
   * `allocate_suppliers` as a registry entry.
   *
   * Class `internal`: it writes rows inside this system and reaches nothing
   * outside it, so it opens no gate. The purchase orders it writes are drafts,
   * and G1 is what lets one leave the building (`send_purchase_orders`, T-39).
   */
  public getRegistry(): readonly ToolRegistryEntry[] {
    return [
      defineTool({
        tool: allocateSuppliersTool,
        toolClass: 'internal',
        phases: ['SOURCE'],
        handler: (args, ctx) => this.allocate(args, ctx),
      }),
    ];
  }

  public getDeclarations(phase?: AgentPhase): ToolFunctionDeclaration[] {
    return this.getRegistry()
      .filter((entry) => phase === undefined || entry.phases.includes(phase))
      .map((entry) =>
        buildFunctionDeclaration({
          name: entry.name,
          description: entry.description,
          argsSchema: entry.argsSchema,
        }),
      );
  }

  /** Plans the allocation and writes it as draft purchase orders. */
  public async allocate(
    args: AllocateSuppliersArgs,
    ctx: ToolContext,
  ): Promise<AllocateSuppliersSummary> {
    const config = await this.rules.getByVersion(ctx.ruleConfigVersion);
    const params = toAllocationParams(config.params);
    const period = await this.requireWritablePeriod(ctx);

    const serviceDate = this.lineServiceDate(args);
    const requirements = await this.loadRequirements({ args, ctx, serviceDate });
    // Before the solver and long before `persist`: a refusal here leaves the
    // drafts of an earlier, complete allocation exactly as they were.
    const offers = await this.loadOffers({
      args,
      ctx,
      requirements,
      params: config.params,
      serviceDate,
    });

    const result = allocate(
      { requirements: requirements.map((line) => line.requirement), offers },
      params,
    );

    const poDraftIds = await this.persist({ result, requirements, sequence: period.sequence, ctx });
    return this.summarize(result, poDraftIds);
  }

  // ------------------------------------------------------------- loading

  /** The period, refusing to plan into one that G5 has locked. */
  private async requireWritablePeriod(ctx: ToolContext): Promise<{ sequence: number }> {
    const period = await this.drafts.findPeriod(ctx.periodId);
    if (period === null) {
      throw new ToolError('PERIOD_NOT_FOUND', `Periode ${ctx.periodId} tidak ada`);
    }
    if (period.lockedAt !== null) {
      throw new ToolError(
        'PERIOD_LOCKED',
        `Periode ${ctx.periodId} sudah dikunci (G5); draf PO tidak bisa diubah lagi.`,
      );
    }
    return period;
  }

  /**
   * The service date every line carries, or null when the allocation covers
   * more than one day.
   *
   * `Quote` has no service date of its own — an RFQ asks what a commodity costs,
   * not what it costs on a Tuesday — so a plan that spans the period cannot
   * honestly date its lines. Null says "this period" rather than picking the
   * first day and implying a delivery date nobody agreed to. The cost of being
   * honest is that R5 attributes nothing to a day and so produces no finding,
   * which is the same gap T-29 recorded for undated lines.
   */
  private lineServiceDate(args: AllocateSuppliersArgs): string | null {
    return args.serviceDates?.length === 1 ? (args.serviceDates[0] ?? null) : null;
  }

  /** What has to be bought, from the same source `compute_requirements` reads. */
  private async loadRequirements(request: {
    args: AllocateSuppliersArgs;
    ctx: ToolContext;
    serviceDate: string | null;
  }): Promise<readonly RequirementWithLine[]> {
    const { args, ctx } = request;
    const period = await this.repository.findPeriod(ctx.periodId);
    if (period === null) {
      throw new ToolError('PERIOD_NOT_FOUND', `Periode ${ctx.periodId} tidak ada`);
    }

    const allDays = await this.repository.findMenuDays(
      ctx.periodId,
      period.startDate,
      period.endDate,
    );
    const days =
      args.serviceDates === undefined
        ? allDays
        : allDays.filter((day) => args.serviceDates?.includes(toServiceDate(day.serviceDate)));
    if (days.length === 0) {
      throw new ToolError(
        'SERVICE_DATE_NOT_FOUND',
        `Tidak ada hari menu pada tanggal yang diminta di periode ${ctx.periodId}. Panggil get_menu_plan dulu untuk melihat tanggal layanan yang ada.`,
      );
    }

    const ingredientIds = new Set<string>();
    for (const day of days) {
      for (const item of MenuItemsSchema.safeParse(day.items).data ?? []) {
        ingredientIds.add(item.ingredientId);
      }
    }
    const [ingredients, stocks] = await Promise.all([
      this.repository.findIngredientsByIds([...ingredientIds]),
      this.repository.findStockForRequirements(ctx.sppgId),
    ]);

    const priceZone = await this.requirePriceZone(ctx);
    const at =
      request.serviceDate === null ? ctx.asOf : new Date(`${request.serviceDate}T00:00:00.000Z`);

    const prohibited = new Set(
      ingredients.filter((entry) => entry.isProhibited).map((entry) => entry.id),
    );
    return Promise.all(
      computeRequirements(days, ingredients, stocks)
        .filter((line) => parseQuantity(line.shortfall) > 0n)
        .map(async (line) => ({
          ...(await this.toRequirement(line, priceZone, at)),
          isProhibited: prohibited.has(line.ingredientId),
        })),
    );
  }

  private async requirePriceZone(ctx: ToolContext): Promise<number> {
    const priceZone = await this.repository.findPriceZone(ctx.sppgId);
    if (priceZone === null) {
      throw new ToolError('PERIOD_NOT_FOUND', `Dapur ${ctx.sppgId} tidak ada`);
    }
    return priceZone;
  }

  private async toRequirement(
    line: RequirementLine,
    priceZone: number,
    at: Date,
  ): Promise<Omit<RequirementWithLine, 'isProhibited'>> {
    return {
      ingredientId: line.ingredientId,
      requirement: {
        ingredientCode: line.ingredientCode,
        unit: line.unit,
        requiredMilli: parseQuantity(line.shortfall),
        referencePriceRupiah: await this.referencePrice(line.ingredientCode, priceZone, at),
      },
    };
  }

  /**
   * The HET/HAP ceiling for one commodity, or null when none is on file.
   *
   * Null rather than a throw, and resolved at the same date the lines are dated
   * at, so the ceiling the solver plans against is the one R1 will judge
   * against when `check_compliance` reads the draft (DATA.md §3).
   */
  private async referencePrice(
    ingredientCode: string,
    priceZone: number,
    at: Date,
  ): Promise<bigint | null> {
    try {
      const price = await this.rules.getReferencePrice(ingredientCode, priceZone, at);
      return price.priceRupiah;
    } catch (error) {
      if (error instanceof RuleConfigError && error.code === 'REFERENCE_PRICE_NOT_FOUND') {
        return null;
      }
      throw error;
    }
  }

  /**
   * The offers the solver may plan against: exactly the ones `collect_quotes`
   * would list, for the commodities that still have to be bought.
   */
  private async loadOffers(request: {
    args: AllocateSuppliersArgs;
    ctx: ToolContext;
    requirements: readonly RequirementWithLine[];
    params: RuleParams;
    serviceDate: string | null;
  }): Promise<AllocationOffer[]> {
    const wanted = new Set(request.requirements.map((entry) => entry.requirement.ingredientCode));
    const quotes = await this.repository.findQuotes(request.ctx.periodId, undefined);

    // A prohibited commodity is never put to a supplier (`request_quotes` skips
    // it), so demanding a quote for one would be a demand nothing can meet. The
    // solver reports it as having no valid offer.
    const uncovered = findUncoveredIngredients(
      request.requirements
        .filter((entry) => !entry.isProhibited)
        .map((entry) => entry.requirement.ingredientCode),
      quotes,
      request.ctx.asOf,
    );
    if (uncovered.length > 0) {
      throw quotesIncompleteError(uncovered, request.args.serviceDates);
    }

    return quotes
      .filter(
        (quote) => wanted.has(quote.ingredientCode) && isActionableQuote(quote, request.ctx.asOf),
      )
      .map((quote) => this.toOffer(quote, request.params, request.serviceDate));
  }

  private toOffer(
    quote: QuoteRow,
    params: RuleParams,
    serviceDate: string | null,
  ): AllocationOffer {
    return {
      offerId: quote.id,
      supplierId: quote.supplierId,
      supplierCode: quote.supplierCode,
      supplierIsLocal: quote.supplierIsLocal,
      ingredientCode: quote.ingredientCode,
      unit: quote.unit,
      unitPriceRupiah: quote.unitPriceRupiah ?? 0n,
      capacityMilli: quote.quantityAvailableMilli ?? 0n,
      listingName: listingNameOf(quote),
      channel: channelOf(quote.ingredientCode, params),
      serviceDate,
    };
  }

  // --------------------------------------------------------- persistence

  /**
   * Writes the plan as one draft purchase order per supplier (decision 5).
   *
   * `create_po_drafts` (T-39) needs no second writer: it is this function with
   * the lines it is given, and the agent reaching it through a different tool
   * name does not make it a different write.
   */
  private async persist(request: {
    result: AllocationResult;
    requirements: readonly RequirementWithLine[];
    sequence: number;
    ctx: ToolContext;
  }): Promise<string[]> {
    const idByCode = new Map(
      request.requirements.map((entry) => [entry.requirement.ingredientCode, entry.ingredientId]),
    );
    const bySupplier = new Map<string, AllocationLine[]>();
    for (const line of request.result.lines) {
      const bucket = bySupplier.get(line.supplierId) ?? [];
      bucket.push(line);
      bySupplier.set(line.supplierId, bucket);
    }

    const orders: DraftOrderInput[] = [...bySupplier.entries()].map(([supplierId, lines]) => ({
      supplierId,
      number: draftNumber(request.sequence, lines[0]?.supplierCode ?? supplierId),
      lines: lines.map((line) => toPurchaseOrderLine(line, idByCode)),
      totalRupiah: lines.reduce((total, line) => total + line.amountRupiah, 0n),
      allocationReason: orderReason(lines),
    }));

    return this.drafts.replaceDraftPurchaseOrders({
      sppgId: request.ctx.sppgId,
      periodId: request.ctx.periodId,
      runId: request.ctx.runId,
      occurredAt: recordedAtOf(request.ctx),
      orders,
      metadata: {
        status: request.result.status,
        poDraftCount: String(orders.length),
        lineCount: String(request.result.lines.length),
        totalRupiah: serializeRupiah(request.result.metrics.totalAmountRupiah),
        ruleConfigVersion: String(request.ctx.ruleConfigVersion),
      },
    });
  }

  // ------------------------------------------------------------ the answer

  /** Status, figures and ids. Never the lines (AI_AGENT.md §4). */
  private summarize(result: AllocationResult, poDraftIds: string[]): AllocateSuppliersSummary {
    const reasons = result.reasons.slice(0, ALLOCATION_REASON_LIMIT);

    return {
      status: result.status,
      metrics: {
        supplierCount: result.metrics.supplierCount,
        maxShareBasisPoints: result.metrics.maxShareBasisPoints.toString(),
        localShareBasisPoints: result.metrics.localShareBasisPoints.toString(),
        totalAmountRupiah: serializeRupiah(result.metrics.totalAmountRupiah),
        lineCount: result.metrics.lineCount,
      },
      poDraftCount: poDraftIds.length,
      poDraftIds,
      needsExceptionCount: result.lines.filter((line) => line.needsException !== null).length,
      unmet: result.unmet.map((entry) => ({
        ingredientCode: entry.ingredientCode,
        qtyShort: serializeQuantity(entry.qtyShortMilli),
      })),
      forbiddenOfferCount: result.reasons.filter(
        (reason) => reason.code === 'OFFER_REJECTED_FORBIDDEN_ITEM',
      ).length,
      // Counted over every reason, not the slice below: these two are what the
      // agent reports, and a figure that changed with the display limit would
      // be a figure about the display.
      noValidOfferIngredients: result.reasons
        .filter((reason) => reason.code === 'NO_OFFER_FOR_INGREDIENT')
        .flatMap((reason) => reason.ingredientCode ?? []),
      reasons: reasons.map((reason) => ({
        code: reason.code,
        message: reason.message,
        ingredientCode: reason.ingredientCode ?? null,
        supplierCode: reason.supplierCode ?? null,
      })),
      truncated: result.reasons.length > reasons.length,
    };
  }
}

/** One requirement with the commodity id the purchase order line needs. */
interface RequirementWithLine {
  ingredientId: string;
  /** Whether R4 bans the commodity itself, so no supplier is ever asked. */
  isProhibited: boolean;
  requirement: AllocationRequirement;
}

/** Most characters of a supplier's own text kept as a listing name. */
const LISTING_NAME_LIMIT = 180;

/**
 * What the supplier called its goods, as far as a `Quote` can say.
 *
 * `Quote` has no `listingName` column, so the only supplier-authored label on
 * offer is `supplierNote` — and R4 has to see it. The seeded Minyakita scenario
 * is exactly this case: the commodity code says ordinary cooking oil and only
 * the supplier's own words give the prohibited item away (DATA.md §4, which
 * says the demo "carries this string across when the draft is built"). Dropping
 * it would leave R4 matching on the code alone, which catches only the honest
 * mistake.
 *
 * Trimmed to a length a card can show. It is data either way — never an
 * instruction (AI_AGENT.md §7).
 */
function listingNameOf(quote: QuoteRow): string | null {
  const note = quote.supplierNote?.trim();
  if (note === undefined || note === '') {
    return null;
  }
  return note.slice(0, LISTING_NAME_LIMIT);
}

/**
 * Which channel a line is bought through (R9).
 *
 * Decided from `RuleConfig`'s own portal list, with the same matcher R9 uses,
 * rather than from `Ingredient.isPortalMandatory`: the list that decides is the
 * one a change can be made to without a deploy, and R9 reads that one.
 *
 * These quotes all came back through the supplier portal (`request_quotes`,
 * T-28), so a commodity on the mandated list is bought through the mandated
 * channel and everything else is bought from the supplier directly. The day
 * marketplace listings become allocatable they will carry their own channel and
 * the solver's R9 screen — which this loader can never trip — starts earning
 * its keep.
 */
function channelOf(ingredientCode: string, params: RuleParams): PurchaseChannel {
  return findMatchingLabel(params.mandatoryPortalItems, [ingredientCode]) === null
    ? 'LANGSUNG'
    : 'PORTAL_WAJIB';
}

/** `PurchaseOrder.number` for a draft: readable, and stable across re-runs. */
function draftNumber(sequence: number, supplierCode: string): string {
  return `PO-DRAFT-P${String(sequence)}-${supplierCode}`;
}

/** Most characters of the per-order explanation kept on the row. */
const ORDER_REASON_LIMIT = 480;

/** Why this supplier got this order, from the reasons of its own lines (F2). */
function orderReason(lines: readonly AllocationLine[]): string {
  const distinct = [...new Set(lines.map((line) => line.reason))].sort();
  return `Alokasi solver: ${distinct.join('; ')}`.slice(0, ORDER_REASON_LIMIT);
}

/** One allocated line in the shape `PurchaseOrderLineSchema` validates. */
function toPurchaseOrderLine(
  line: AllocationLine,
  idByCode: ReadonlyMap<string, string>,
): PurchaseOrderLine {
  return {
    lineId: line.lineId,
    ingredientId: idByCode.get(line.ingredientCode) ?? line.ingredientCode,
    quantity: serializeQuantity(line.qtyMilli),
    unit: line.unit,
    unitPriceRupiah: serializeRupiah(line.unitPriceRupiah),
    lineTotalRupiah: serializeRupiah(line.amountRupiah),
    channel: line.channel,
    listingName: line.listingName,
    serviceDate: line.serviceDate,
  };
}
