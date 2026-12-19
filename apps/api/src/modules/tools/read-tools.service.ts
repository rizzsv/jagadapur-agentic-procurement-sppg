import { Injectable } from '@nestjs/common';
import {
  buildFunctionDeclaration,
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

import type { ToolContext } from './domain/context.js';
import { ToolError } from './domain/errors.js';
import { summarizeQuotes } from './domain/quotes.js';
import { computeRequirements, type RequirementMenuDay } from './domain/requirements.js';
import { limitRows, toServiceDate } from './domain/result.js';
import {
  defineReadTool,
  toolFailure,
  type ReadToolOutcome,
  type ReadToolRegistryEntry,
} from './read-tool-registry.js';
import { ToolsRepository } from './tools.repository.js';

/**
 * The seven read tools of T-27 (AI_AGENT.md §3, tools 1-6 and 8).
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
  private readonly registry: readonly ReadToolRegistryEntry[];

  public constructor(
    private readonly repository: ToolsRepository,
    private readonly rules: RulesService,
  ) {
    this.registry = this.buildRegistry();
  }

  /** Every read tool, for the executor and for tests. */
  public getRegistry(): readonly ReadToolRegistryEntry[] {
    return this.registry;
  }

  /**
   * Declarations for one phase, or for every read tool when no phase is given.
   * A tool outside the phase is not declared at all, rather than declared and
   * refused (AI_AGENT.md §3).
   */
  public getDeclarations(phase?: AgentPhase): ToolFunctionDeclaration[] {
    return this.registry
      .filter((entry) => phase === undefined || entry.phases.includes(phase))
      .map((entry) =>
        buildFunctionDeclaration({
          name: entry.name,
          description: this.describe(entry.name),
          argsSchema: entry.argsSchema,
        }),
      );
  }

  /**
   * Runs a read tool by name.
   *
   * Never throws for anything the model did: an unknown tool and bad arguments
   * both come back as a structured failure, because the orchestrator feeds them
   * back as an observation and lets the model correct itself (AI_AGENT.md §7).
   */
  public async runReadTool(
    name: string,
    rawArgs: unknown,
    ctx: ToolContext,
  ): Promise<ReadToolOutcome> {
    const entry = this.registry.find((candidate) => candidate.name === name);
    if (entry === undefined) {
      return toolFailure(
        name,
        new ToolError(
          'TOOL_NOT_FOUND',
          `Tool ${name} tidak ada. Tool baca yang tersedia: ${this.registry
            .map((candidate) => candidate.name)
            .join(', ')}.`,
        ),
      );
    }
    return entry.handler(rawArgs, ctx);
  }

  private describe(name: string): string {
    const definition = [
      getMenuPlanTool,
      computeRequirementsTool,
      getInventoryTool,
      searchCatalogTool,
      getReferencePriceTool,
      listSuppliersTool,
      collectQuotesTool,
    ].find((candidate) => candidate.name === name);
    return definition?.description ?? '';
  }

  private buildRegistry(): readonly ReadToolRegistryEntry[] {
    return [
      defineReadTool(getMenuPlanTool, ['PLAN', 'SOURCE'], (args, ctx) =>
        this.getMenuPlan(args, ctx),
      ),
      defineReadTool(computeRequirementsTool, ['PLAN', 'SOURCE'], (args, ctx) =>
        this.computeRequirements(args, ctx),
      ),
      defineReadTool(getInventoryTool, ['PLAN', 'SOURCE'], (args, ctx) =>
        this.getInventory(args, ctx),
      ),
      defineReadTool(searchCatalogTool, ['SOURCE'], (args, ctx) => this.searchCatalog(args, ctx)),
      defineReadTool(getReferencePriceTool, ['SOURCE'], (args, ctx) =>
        this.getReferencePrice(args, ctx),
      ),
      defineReadTool(listSuppliersTool, ['SOURCE'], (args, ctx) => this.listSuppliers(args, ctx)),
      defineReadTool(collectQuotesTool, ['SOURCE'], (args, ctx) => this.collectQuotes(args, ctx)),
    ];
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

  private async searchCatalog(args: SearchCatalogArgs, _ctx: ToolContext): Promise<unknown> {
    const rows = await this.repository.searchIngredients(
      args.query,
      args.category,
      TOOL_ROW_LIMIT + 1,
    );
    const limited = limitRows(rows);

    return {
      query: args.query,
      count: limited.returned,
      truncated: limited.truncated,
      // Said out loud so the model does not wait for a price that is not here
      // yet: the marketplace mock is T-28.
      priceNote: 'Katalog ini belum memuat harga lokapasar (menyusul di T-28).',
      items: limited.rows.map((row) => ({
        ingredientId: row.id,
        ingredientCode: row.code,
        name: row.name,
        unit: row.unit,
        category: row.category,
        isPortalMandatory: row.isPortalMandatory,
        isProhibited: row.isProhibited,
        prohibitedReason: row.prohibitedReason,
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
    const ingredientId = await this.resolveIngredientId(args.ingredientCode);
    const rows = await this.repository.findSuppliers(ctx.sppgId, args.isLocal, ingredientId);
    const limited = limitRows(rows);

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
