import { Injectable } from '@nestjs/common';
import {
  buildFunctionDeclaration,
  checkComplianceTool,
  collectQuotesTool,
  computeRequirementsTool,
  getInventoryTool,
  getMenuPlanTool,
  getReferencePriceTool,
  listSuppliersTool,
  searchCatalogTool,
  serializeRupiah,
  serializeQuantity,
  TOOL_ROW_LIMIT,
  MENU_DAY_LIMIT,
  type AgentPhase,
  type CheckComplianceArgs,
  type CollectQuotesArgs,
  type ComputeRequirementsArgs,
  type GetInventoryArgs,
  type GetMenuPlanArgs,
  type GetReferencePriceArgs,
  type ListSuppliersArgs,
  type SearchCatalogArgs,
  type ToolFunctionDeclaration,
} from '@dapurjaga/shared';

import { RuleConfigError } from '../rules/domain/errors.js';
import { RulesService } from '../rules/rules.service.js';

import { ComplianceService } from './compliance.service.js';
import type { ToolContext } from './domain/context.js';
import { ToolError } from './domain/errors.js';
import { summarizeQuotes } from './domain/quotes.js';
import { computeRequirements, type RequirementMenuDay } from './domain/requirements.js';
import { limitRows, toServiceDate } from './domain/result.js';
import { SourcingDataService } from './sourcing-data.service.js';
import {
  defineTool,
  runFromRegistry,
  type ToolOutcome,
  type ToolRegistryEntry,
} from './tool-registry.js';
import { ToolsRepository, type SupplierRow } from './tools.repository.js';

/**
 * The read tools of T-27 and T-29 (AI_AGENT.md §3, tools 1-6, 8 and 10).
 *
 * Every handler reads, none writes and none calls anything outside the process.
 * The kitchen, period and clock come from the run context, never from the
 * model's arguments, so the blast radius of a prompt injection is "a question
 * about this run's own data".
 *
 * The orchestrator (T-32) and the gate-checking executor (T-38) are not here.
 * What they need from this module is the registry: `phases` for what to declare
 * and `toolClass` for what needs a gate.
 */
@Injectable()
export class ReadToolsService {
  private readonly registry: readonly ToolRegistryEntry[];

  public constructor(
    private readonly repository: ToolsRepository,
    private readonly rules: RulesService,
    private readonly market: SourcingDataService,
    private readonly compliance: ComplianceService,
  ) {
    this.registry = this.buildRegistry();
  }

  /** Every read tool, for the executor and for tests. */
  public getRegistry(): readonly ToolRegistryEntry[] {
    return this.registry;
  }

  /**
   * Declarations for one phase, or for every read tool when no phase is given.
   * A tool outside the phase is not declared at all, rather than declared and
   * refused (AI_AGENT.md §3).
   *
   * `ToolRegistryService` is what the orchestrator asks; this stays because the
   * read tools are a meaningful set on their own.
   */
  public getDeclarations(phase?: AgentPhase): ToolFunctionDeclaration[] {
    return this.registry
      .filter((entry) => phase === undefined || entry.phases.includes(phase))
      .map((entry) =>
        buildFunctionDeclaration({
          name: entry.name,
          description: entry.description,
          argsSchema: entry.argsSchema,
        }),
      );
  }

  /** Runs one of the read tools by name. */
  public async runReadTool(name: string, rawArgs: unknown, ctx: ToolContext): Promise<ToolOutcome> {
    return runFromRegistry(this.registry, name, { rawArgs, ctx });
  }

  private buildRegistry(): readonly ToolRegistryEntry[] {
    return [
      defineTool({
        tool: getMenuPlanTool,
        toolClass: 'read',
        phases: ['PLAN', 'SOURCE'],
        handler: (args, ctx) => this.getMenuPlan(args, ctx),
      }),
      defineTool({
        tool: computeRequirementsTool,
        toolClass: 'read',
        phases: ['PLAN', 'SOURCE'],
        handler: (args, ctx) => this.computeRequirements(args, ctx),
      }),
      defineTool({
        tool: getInventoryTool,
        toolClass: 'read',
        phases: ['PLAN', 'SOURCE'],
        handler: (args, ctx) => this.getInventory(args, ctx),
      }),
      defineTool({
        tool: searchCatalogTool,
        toolClass: 'read',
        phases: ['SOURCE'],
        handler: (args, ctx) => this.searchCatalog(args, ctx),
      }),
      defineTool({
        tool: getReferencePriceTool,
        toolClass: 'read',
        phases: ['SOURCE'],
        handler: (args, ctx) => this.getReferencePrice(args, ctx),
      }),
      defineTool({
        tool: listSuppliersTool,
        toolClass: 'read',
        phases: ['SOURCE'],
        handler: (args, ctx) => this.listSuppliers(args, ctx),
      }),
      defineTool({
        tool: collectQuotesTool,
        toolClass: 'read',
        phases: ['SOURCE'],
        handler: (args, ctx) => this.collectQuotes(args, ctx),
      }),
      defineTool({
        tool: checkComplianceTool,
        toolClass: 'read',
        // Declared in both phases that have rules to run (AI_AGENT.md §3).
        phases: ['SOURCE', 'SETTLE'],
        handler: (args, ctx) => this.checkCompliance(args, ctx),
      }),
    ];
  }

  /**
   * R1-R10 over this run's drafts or invoices (T-29).
   *
   * A read tool: it evaluates rules over data it reads and writes nothing, so
   * it opens no gate. The loader lives in `ComplianceService` and the rules
   * themselves in `rules/domain/compliance`, which is why this handler is one
   * line — the tool's job is to be callable, not to know the rules.
   */
  private async checkCompliance(args: CheckComplianceArgs, ctx: ToolContext): Promise<unknown> {
    return this.compliance.check(args, ctx);
  }

  /**
   * The period's own dates clamp whatever range the model asks for, and the
   * result is capped at ten days: a period is ten days, and a wider question is
   * a question about data that does not exist.
   */
  private async resolveRange(
    ctx: ToolContext,
    startDate: string | undefined,
    endDate: string | undefined,
  ): Promise<{ from: Date; to: Date }> {
    const period = await this.repository.findPeriod(ctx.periodId);
    if (period === null) {
      throw new ToolError('PERIOD_NOT_FOUND', `Periode ${ctx.periodId} tidak ada`);
    }

    const requestedFrom =
      startDate === undefined ? period.startDate : new Date(`${startDate}T00:00:00.000Z`);
    const requestedTo =
      endDate === undefined ? period.endDate : new Date(`${endDate}T00:00:00.000Z`);

    return {
      from: requestedFrom < period.startDate ? period.startDate : requestedFrom,
      to: requestedTo > period.endDate ? period.endDate : requestedTo,
    };
  }

  private async getMenuPlan(args: GetMenuPlanArgs, ctx: ToolContext): Promise<unknown> {
    const { from, to } = await this.resolveRange(ctx, args.startDate, args.endDate);
    const days = await this.repository.findMenuDays(ctx.periodId, from, to);
    const limited = limitRows(days, MENU_DAY_LIMIT);

    const ingredientIds = new Set<string>();
    for (const day of limited.rows) {
      for (const item of this.readItems(day)) {
        ingredientIds.add(item.ingredientId);
      }
    }
    const ingredients = await this.repository.findIngredientsByIds([...ingredientIds]);
    const codeById = new Map(ingredients.map((ingredient) => [ingredient.id, ingredient.code]));

    return {
      periodId: ctx.periodId,
      from: toServiceDate(from),
      to: toServiceDate(to),
      dayCount: limited.returned,
      truncated: limited.truncated,
      days: limited.rows.map((day) => ({
        serviceDate: toServiceDate(day.serviceDate),
        portions: day.portions,
        notes: day.notes,
        items: this.readItems(day).map((item) => ({
          ingredientId: item.ingredientId,
          ingredientCode: codeById.get(item.ingredientId) ?? null,
          dish: item.dish ?? null,
          gramsPerPortion: item.gramsPerPortion ?? null,
          unitsPerPortion: item.unitsPerPortion ?? null,
        })),
      })),
    };
  }

  /**
   * Menu items as stored, validated. `get_menu_plan` only reports them, so a
   * malformed line is reported as-is rather than stopping the read; it is
   * `compute_requirements` that must refuse to guess.
   */
  private readItems(day: RequirementMenuDay): {
    ingredientId: string;
    dish?: string;
    gramsPerPortion?: string;
    unitsPerPortion?: string;
  }[] {
    if (!Array.isArray(day.items)) {
      return [];
    }
    return day.items.filter(
      (item): item is { ingredientId: string } & Record<string, string> =>
        typeof item === 'object' &&
        item !== null &&
        'ingredientId' in item &&
        typeof (item as { ingredientId: unknown }).ingredientId === 'string',
    );
  }

  private async computeRequirements(
    args: ComputeRequirementsArgs,
    ctx: ToolContext,
  ): Promise<unknown> {
    const { from, to } = await this.resolveRange(ctx, undefined, undefined);
    const allDays = await this.repository.findMenuDays(ctx.periodId, from, to);
    const days =
      args.serviceDates === undefined
        ? allDays
        : allDays.filter((day) => args.serviceDates?.includes(toServiceDate(day.serviceDate)));

    const ingredientIds = new Set<string>();
    for (const day of days) {
      for (const item of this.readItems(day)) {
        ingredientIds.add(item.ingredientId);
      }
    }

    const [ingredients, stocks] = await Promise.all([
      this.repository.findIngredientsByIds([...ingredientIds]),
      this.repository.findStockForRequirements(ctx.sppgId),
    ]);

    const lines = computeRequirements(days, ingredients, stocks);
    const limited = limitRows(lines);

    return {
      periodId: ctx.periodId,
      serviceDates: days.map((day) => toServiceDate(day.serviceDate)),
      dayCount: days.length,
      lineCount: limited.returned,
      truncated: limited.truncated,
      lines: limited.rows,
    };
  }

  private async getInventory(args: GetInventoryArgs, ctx: ToolContext): Promise<unknown> {
    const rows = await this.repository.findLatestStock(ctx.sppgId, args.ingredientCodes);
    const limited = limitRows(rows);

    return {
      count: limited.returned,
      truncated: limited.truncated,
      items: limited.rows.map((row) => ({
        ingredientId: row.ingredientId,
        ingredientCode: row.ingredientCode,
        name: row.name,
        unit: row.unit,
        quantity: serializeQuantity(row.quantityMilli),
        countedAt: row.countedAt.toISOString(),
      })),
    };
  }

  /**
   * The catalogue, now with the cheapest marketplace price per commodity
   * (T-28).
   *
   * The price is looked up only for the rows actually returned, after the row
   * limit has been applied: pricing a hundred commodities to show fifty would
   * be a hundred lookups for fifty answers.
   *
   * `cheapestMarketplacePriceRupiah` is null, not absent, where nothing is on
   * sale — a prohibited commodity has no price because nobody may sell it (R4),
   * and a missing field would read as "not looked up".
   */
  private async searchCatalog(args: SearchCatalogArgs, ctx: ToolContext): Promise<unknown> {
    const rows = await this.repository.searchIngredients(
      args.query,
      args.category,
      TOOL_ROW_LIMIT + 1,
    );
    const limited = limitRows(rows);

    const date = toServiceDate(ctx.asOf);
    const priceByCode = await this.market.cheapestPriceByCode(
      limited.rows.map((row) => row.code),
      date,
    );

    return {
      query: args.query,
      count: limited.returned,
      truncated: limited.truncated,
      priceDate: date,
      priceNote:
        'Harga lokapasar termurah pada tanggal run, indikatif. Batas HET/HAP dibaca lewat get_reference_price.',
      items: limited.rows.map((row) => ({
        ingredientId: row.id,
        ingredientCode: row.code,
        name: row.name,
        unit: row.unit,
        category: row.category,
        isPortalMandatory: row.isPortalMandatory,
        isProhibited: row.isProhibited,
        prohibitedReason: row.prohibitedReason,
        cheapestMarketplacePriceRupiah: priceByCode.get(row.code) ?? null,
      })),
    };
  }

  /**
   * The HET/HAP ceiling for one commodity on one date (R1).
   *
   * The zone comes from the kitchen, never from the model. No price on file is
   * a result — "tidak ada harga acuan" — not an absent limit: R1 cannot be
   * judged without a ceiling, and silence must not read as permission.
   */
  private async getReferencePrice(args: GetReferencePriceArgs, ctx: ToolContext): Promise<unknown> {
    const priceZone = await this.repository.findPriceZone(ctx.sppgId);
    if (priceZone === null) {
      throw new ToolError('PERIOD_NOT_FOUND', `Dapur ${ctx.sppgId} tidak ada`);
    }

    const at = args.date === undefined ? ctx.asOf : new Date(`${args.date}T00:00:00.000Z`);
    const base = {
      ingredientCode: args.ingredientCode,
      kind: args.kind,
      priceZone,
      date: toServiceDate(at),
    };

    try {
      const price = await this.rules.getReferencePrice(args.ingredientCode, priceZone, at);
      if (price.kind !== args.kind) {
        return {
          ...base,
          found: false,
          availableKind: price.kind,
          message: `Tidak ada harga acuan ${args.kind} untuk ${args.ingredientCode}; yang ada ${price.kind}. Panggil lagi dengan kind ${price.kind}.`,
        };
      }

      return {
        ...base,
        found: true,
        priceRupiah: serializeRupiah(price.priceRupiah),
        effectiveFrom: price.effectiveFrom.toISOString(),
        source: price.source,
        sourceNote: price.sourceNote,
      };
    } catch (error) {
      if (error instanceof RuleConfigError && error.code === 'REFERENCE_PRICE_NOT_FOUND') {
        return {
          ...base,
          found: false,
          message: `Tidak ada harga acuan untuk ${args.ingredientCode} di zona ${String(priceZone)} pada ${toServiceDate(at)}. Jangan anggap berarti tanpa batas: minta pengecualian (G2) atau pakai bahan lain.`,
        };
      }
      throw error;
    }
  }

  /**
   * Active suppliers of this kitchen. No bank field is read or returned
   * (SECURITY.md §1) — see the `select` in the repository.
   */
  private async listSuppliers(args: ListSuppliersArgs, ctx: ToolContext): Promise<unknown> {
    // Resolved even though the id is no longer used for the query: an unknown
    // commodity code must still be reported as unknown rather than quietly
    // returning every supplier.
    await this.resolveIngredientId(args.ingredientCode);
    const rows = await this.repository.findSuppliers(ctx.sppgId, args.isLocal);
    const filtered = await this.filterBySelling(rows, args.ingredientCode);
    const limited = limitRows(filtered);

    return {
      count: limited.returned,
      localCount: limited.rows.filter((row) => row.isLocal).length,
      truncated: limited.truncated,
      suppliers: limited.rows.map((row) => ({
        supplierId: row.id,
        supplierCode: row.code,
        name: row.name,
        isLocal: row.isLocal,
        district: row.district,
        province: row.province,
        contactLabel: row.contactLabel,
      })),
    };
  }

  private async collectQuotes(args: CollectQuotesArgs, ctx: ToolContext): Promise<unknown> {
    const ingredientId = await this.resolveIngredientId(args.ingredientCode);
    const quotes = await this.repository.findQuotes(ctx.periodId, ingredientId);
    const summary = summarizeQuotes(quotes, ctx.asOf);
    const limited = limitRows(summary.offers);

    return {
      periodId: ctx.periodId,
      asOf: ctx.asOf.toISOString(),
      ingredientCode: args.ingredientCode ?? null,
      quoteCount: quotes.length,
      offerCount: limited.returned,
      truncated: limited.truncated,
      perIngredient: summary.tallies,
      offers: limited.rows,
    };
  }

  /**
   * Narrows a supplier list to the ones that sell a commodity (T-28).
   *
   * The portal answers this, not the Quote table. Filtering on existing quotes
   * meant "has already been asked", so the tool whose job is to find suppliers
   * worth asking could not see a supplier nobody had asked yet — assumption #3
   * of T-27, now closed.
   */
  private async filterBySelling(
    rows: readonly SupplierRow[],
    ingredientCode: string | undefined,
  ): Promise<SupplierRow[]> {
    if (ingredientCode === undefined) {
      return [...rows];
    }
    const selling = await this.market.suppliersSelling(
      rows.map((row) => row.id),
      ingredientCode,
    );
    return rows.filter((row) => selling.has(row.id));
  }

  /** Turns a commodity code from the model into an id, or refuses clearly. */
  private async resolveIngredientId(code: string | undefined): Promise<string | undefined> {
    if (code === undefined) {
      return undefined;
    }
    const ingredient = await this.repository.findIngredientByCode(code);
    if (ingredient === null) {
      throw new ToolError(
        'INGREDIENT_NOT_FOUND',
        `Bahan dengan kode ${code} tidak ada di katalog`,
        {
          ingredientCode: code,
        },
      );
    }
    return ingredient.id;
  }
}
