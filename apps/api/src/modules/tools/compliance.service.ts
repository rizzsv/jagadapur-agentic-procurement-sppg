import { Injectable, Logger } from '@nestjs/common';
import {
  buildFunctionDeclaration,
  checkComplianceTool,
  parseQuantity,
  multiplyRupiahByQuantity,
  parsePortionGroups,
  PortionGroupsError,
  type AgentPhase,
  type ToolFunctionDeclaration,
  type CheckComplianceArgs,
  type ComplianceSummary,
  type G2PriceComparisonRecord,
  type GoodsReceiptLine,
  type PurchaseOrderLine,
  type RuleResult,
} from '@dapurjaga/shared';

import {
  evaluateCompliance,
  summarizeCompliance,
  type ComplianceInput,
  type CompliancePortionGroup,
  type CompliancePurchaseOrder,
  type CompliancePurchaseOrderLine,
  type ComplianceServiceDay,
} from '../rules/domain/compliance/index.js';
import type { RuleParams } from '../rules/domain/rule-params.js';
import { RulesService, type ReferencePriceLookup } from '../rules/rules.service.js';

import { draftHash } from '../../common/hashing/draft-hash.js';
import {
  ComplianceRepository,
  type ComplianceMenuDayRow,
  type CompliancePurchaseOrderRow,
} from './compliance.repository.js';
import {
  defineTool,
  runFromRegistry,
  type ToolOutcome,
  type ToolRegistryEntry,
} from './tool-registry.js';
import type { ToolContext } from './domain/context.js';
import { comparePrices, isPriceToWaive } from './domain/price-comparison.js';
import { ToolError } from './domain/errors.js';
import { MenuItemsSchema, type MenuItem } from './domain/menu-item.js';
import { toServiceDate } from './domain/result.js';
import { SourcingDataService } from './sourcing-data.service.js';

/**
 * The loader behind `check_compliance` (T-29 decision 6).
 *
 * Everything impure happens here and nothing happens here that a rule could do:
 * it reads the drafts, the menu, the invoices and the approved G2 exceptions,
 * resolves the HET/HAP ceiling for each line, asks the supplier portal which
 * local suppliers sell what, and hands the lot to `evaluateCompliance` as one
 * plain object. The engine then has no reason to query anything, which is what
 * makes it replayable (ARCHITECTURE.md §6).
 *
 * The rule parameters come from `ctx.ruleConfigVersion`, never from "the latest
 * version": a run that started on version 1 is judged against version 1 even
 * after version 2 goes live, so a decision can be explained against the numbers
 * it was actually made against (ADR-008).
 */
@Injectable()
export class ComplianceService {
  /** Why a day's portion split could not be read, for whoever has to fix it. */
  private readonly logger = new Logger(ComplianceService.name);

  public constructor(
    private readonly repository: ComplianceRepository,
    private readonly rules: RulesService,
    private readonly market: SourcingDataService,
  ) {}

  /**
   * `check_compliance` as a registry entry (AI_AGENT.md §3, tool 10).
   *
   * It lives here rather than in `ReadToolsService` because the handler needs
   * this loader, and `ToolRegistryService` composes the registries anyway. The
   * class is still `read`: it evaluates rules over data it reads, writes
   * nothing, and so opens no gate.
   *
   * Built on each call rather than cached in the constructor: there is one
   * entry and no cost to it, and a field would be a second place to look.
   */
  public getRegistry(): readonly ToolRegistryEntry[] {
    return [
      defineTool({
        tool: checkComplianceTool,
        toolClass: 'read',
        // Both phases that have rules to run (AI_AGENT.md §3).
        phases: ['SOURCE', 'SETTLE'],
        handler: (args, ctx) => this.check(args, ctx),
      }),
    ];
  }

  /** Declarations for one phase, or for the tool itself when none is given. */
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

  /** Runs `check_compliance`. Model mistakes come back as results, not throws. */
  public async runTool(name: string, rawArgs: unknown, ctx: ToolContext): Promise<ToolOutcome> {
    return runFromRegistry(this.getRegistry(), name, { rawArgs, ctx });
  }

  /** Evaluates the rules for one phase and summarises them for the agent. */
  public async check(args: CheckComplianceArgs, ctx: ToolContext): Promise<ComplianceSummary> {
    const config = await this.rules.getByVersion(ctx.ruleConfigVersion);
    const loaded =
      args.phase === 'SETTLE'
        ? { input: await this.loadSettleInput(args, ctx) }
        : await this.loadSourceInput(args, ctx, config.params);

    const results = evaluateCompliance(loaded.input, config.params);
    const summary = summarizeCompliance(results);
    const findings = results.filter((f) => f.outcome !== 'PASS');
    await this.repository.recordChecked({
      sppgId: ctx.sppgId,
      periodId: ctx.periodId,
      runId: ctx.runId,
      phase: args.phase,
      verdict: summary.verdict,
      resultCount: summary.resultCount,
      failedRules: [...new Set(findings.map((finding) => finding.rule))].sort(),
      ruleConfigVersion: ctx.ruleConfigVersion,
      findings,
      priceComparisons:
        'orders' in loaded
          ? await this.comparePrices(findings, {
              orders: loaded.orders,
              params: config.params,
              ctx,
            })
          : [],
      ...('draftHash' in loaded ? { draftHash: loaded.draftHash } : {}),
    });
    return summary;
  }

  /** Read only when there is a price to waive, which most checks have not. */
  private async comparePrices(
    findings: readonly RuleResult[],
    request: {
      orders: readonly CompliancePurchaseOrderRow[];
      params: RuleParams;
      ctx: ToolContext;
    },
  ): Promise<G2PriceComparisonRecord[]> {
    if (!findings.some(isPriceToWaive)) {
      return [];
    }
    const { orders, params, ctx } = request;
    const stock = await this.repository.findOfferStock(ctx.periodId);
    return comparePrices({ findings, orders, params, asOf: ctx.asOf, ...stock });
  }

  // ------------------------------------------------------------ SOURCE

  private async loadSourceInput(
    args: CheckComplianceArgs,
    ctx: ToolContext,
    params: RuleParams,
  ): Promise<{
    input: ComplianceInput;
    draftHash: string;
    orders: CompliancePurchaseOrderRow[];
  }> {
    const priceZone = await this.repository.findPriceZone(ctx.sppgId);
    if (priceZone === null) {
      throw new ToolError('PERIOD_NOT_FOUND', `Dapur ${ctx.sppgId} tidak ada`);
    }

    const [orders, menuDays] = await Promise.all([
      this.repository.findDraftPurchaseOrders(ctx.periodId, args.poDraftIds),
      this.repository.findMenuDays(ctx.periodId),
    ]);

    const codeById = await this.repository.findIngredientCodes([
      ...new Set([
        ...orders.flatMap((order) => order.lines.map((line) => line.ingredientId)),
        ...menuDays.flatMap((day) =>
          this.readMenuItems(day.items).map((item) => item.ingredientId),
        ),
      ]),
    ]);

    const lines = orders.flatMap((order) => order.lines);
    const referencePriceOf = await this.rules.getReferencePrices(
      [...new Set(lines.map((line) => codeOf(line, codeById)))],
      priceZone,
      latest(lines.map((line) => pricedAt(line, ctx))),
    );
    const poDrafts = orders.map((order) =>
      this.toDraft({ order, codeById, ctx, referencePriceOf }),
    );

    const hash = draftHash(orders);
    return {
      draftHash: hash,
      orders,
      input: {
        phase: 'SOURCE',
        poDrafts,
        serviceDays: this.toServiceDays({ menuDays, poDrafts, codeById, params }),
        localSuppliersByIngredientCode: await this.resolveLocalSuppliers(ctx, poDrafts),
        approvedExceptions: await this.repository.findSourceExceptions(ctx, hash),
      },
    };
  }

  private toDraft(request: {
    order: {
      id: string;
      supplierId: string;
      supplierIsLocal: boolean;
      totalRupiah: bigint;
      lines: PurchaseOrderLine[];
    };
    codeById: Map<string, string>;
    ctx: ToolContext;
    referencePriceOf: ReferencePriceLookup;
  }): CompliancePurchaseOrder {
    const { order, ...context } = request;
    const lines = order.lines.map((line) => this.toLine({ line, ...context }));
    return {
      poDraftId: order.id,
      supplierId: order.supplierId,
      supplierIsLocal: order.supplierIsLocal,
      totalRupiah: order.totalRupiah,
      lines,
    };
  }

  /**
   * One PO line with its ceiling resolved for its own service date.
   *
   * A commodity with no `ReferencePrice` row yields `null`, not a throw: R1
   * reports that as `NO_REFERENCE_PRICE`, and a read that failed because a
   * ceiling is missing would stop the whole check over one unpriced commodity
   * (DATA.md §3).
   */
  private toLine(request: {
    line: PurchaseOrderLine;
    codeById: Map<string, string>;
    ctx: ToolContext;
    referencePriceOf: ReferencePriceLookup;
  }): CompliancePurchaseOrderLine {
    const { line, codeById, ctx, referencePriceOf } = request;
    const ingredientCode = codeOf(line, codeById);
    const price = referencePriceOf(ingredientCode, pricedAt(line, ctx));

    return {
      lineId: line.lineId,
      ingredientCode,
      listingName: line.listingName,
      quantityMilli: parseQuantity(line.quantity),
      unitPriceRupiah: BigInt(line.unitPriceRupiah),
      lineTotalRupiah: BigInt(line.lineTotalRupiah),
      channel: line.channel,
      referencePriceRupiah: price?.priceRupiah ?? null,
      referencePriceKind: price?.kind ?? null,
      serviceDate: line.serviceDate,
    };
  }

  /** Menu items as stored, or none at all when the JSON does not validate. */
  private readMenuItems(items: unknown): MenuItem[] {
    const parsed = MenuItemsSchema.safeParse(items);
    return parsed.success ? parsed.data : [];
  }

  /**
   * The menu as R5, R6 and R10 read it.
   *
   * Portions per group come from `MenuPlan.portionGroups` and from nowhere
   * else. Before KAN-19 the menu did not record them at all — the split lived
   * in `notes` as prose — so this method divided the day's portions evenly
   * between whichever groups the menu items mentioned. That judged SPPG
   * Melati's 1.200/1.800 day as 1.500/1.500 and understated the allowance by
   * Rp600.000. A split that cannot be read is now reported as unreadable
   * (`groups: null`) rather than replaced with one nobody wrote.
   *
   * `operationalCostRupiah` stays null: nothing records the operational cost
   * yet, and inventing a zero would make every day pass a rule nobody measured.
   * R6 therefore produces nothing, which is still recorded as an assumption.
   *
   * A day whose PO lines are not dated gets no ingredient costs, so R5 produces
   * nothing for it. Reporting "within budget" for a cost nobody has attributed
   * would be a rule reporting what it has not measured.
   */
  private toServiceDays(request: {
    menuDays: readonly ComplianceMenuDayRow[];
    poDrafts: readonly CompliancePurchaseOrder[];
    codeById: Map<string, string>;
    params: RuleParams;
  }): ComplianceServiceDay[] {
    const { menuDays, poDrafts, params } = request;
    const costByDateAndCode = new Map<string, Map<string, bigint>>();
    for (const draft of poDrafts) {
      for (const line of draft.lines) {
        if (line.serviceDate === null) {
          continue;
        }
        const byCode = costByDateAndCode.get(line.serviceDate) ?? new Map<string, bigint>();
        byCode.set(
          line.ingredientCode,
          (byCode.get(line.ingredientCode) ?? 0n) + line.lineTotalRupiah,
        );
        costByDateAndCode.set(line.serviceDate, byCode);
      }
    }

    return menuDays.map((day) => {
      const serviceDate = toServiceDate(day.serviceDate);
      const byCode = costByDateAndCode.get(serviceDate);

      return {
        serviceDate,
        portions: BigInt(day.portions),
        groups: this.readPortionGroups(day, params),
        ingredientCosts:
          byCode === undefined
            ? []
            : [...byCode.entries()]
                .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
                .map(([ingredientCode, costRupiah]) => ({ ingredientCode, costRupiah }))
                .filter((cost) => cost.costRupiah !== 0n),
        operationalCostRupiah: null,
      };
    });
  }

  /**
   * The day's portion split, or null when it cannot be read.
   *
   * Null and not a fallback: R5 turns it into a finding that names the problem,
   * and a rule that says "I cannot judge this day" is worth more to whoever has
   * to fix it than a rule that quietly judges it against a budget the kitchen
   * never had. The validation lives in `@dapurjaga/shared` so the seed that
   * writes the split and the rule that reads it agree by construction.
   */
  private readPortionGroups(
    day: ComplianceMenuDayRow,
    params: RuleParams,
  ): CompliancePortionGroup[] | null {
    try {
      return parsePortionGroups(day.portionGroups, {
        portions: day.portions,
        maxPortionsPerDay: params.maxPortionsPerDay,
      }).map((group): CompliancePortionGroup => ({
        portionGroup: group.groupCode,
        portions: BigInt(group.portions),
      }));
    } catch (error) {
      if (error instanceof PortionGroupsError) {
        this.logger.warn(
          `Pembagian porsi ${toServiceDate(day.serviceDate)} tidak terbaca (${error.code}): ${error.message}. R5 melaporkannya, bukan menebak.`,
        );
        return null;
      }
      throw error;
    }
  }

  /**
   * Active local suppliers that sell each commodity in the drafts (R3).
   *
   * Asked of the supplier portal rather than of the quote table, for the same
   * reason `list_suppliers` was changed in T-28: a supplier nobody has asked
   * yet is exactly the supplier R3 is meant to suggest.
   */
  private async resolveLocalSuppliers(
    ctx: ToolContext,
    poDrafts: readonly CompliancePurchaseOrder[],
  ): Promise<Record<string, string[]>> {
    const codes = [
      ...new Set(poDrafts.flatMap((draft) => draft.lines.map((line) => line.ingredientCode))),
    ].sort();
    if (codes.length === 0) {
      return {};
    }

    const localSupplierIds = await this.repository.findLocalSupplierIds(ctx.sppgId);
    const sellers = await this.market.sellersByIngredient(localSupplierIds, codes);
    return Object.fromEntries(codes.map((code) => [code, [...(sellers.get(code) ?? [])].sort()]));
  }

  // ------------------------------------------------------------ SETTLE

  private async loadSettleInput(
    args: CheckComplianceArgs,
    ctx: ToolContext,
  ): Promise<ComplianceInput> {
    const [invoices, approvedExceptions, budget] = await Promise.all([
      this.repository.findInvoices(ctx.periodId, args.invoiceIds),
      this.repository.findApprovedExceptions(ctx.periodId),
      this.repository.findPeriodBudget(ctx.periodId),
    ]);
    if (budget === null) {
      throw new ToolError('PERIOD_NOT_FOUND', `Periode ${ctx.periodId} tidak ada`);
    }

    return {
      phase: 'SETTLE',
      invoices: invoices.map((invoice) => ({
        invoiceId: invoice.id,
        poDraftId: invoice.purchaseOrderId,
        supplierId: invoice.supplierId,
        amountRupiah: invoice.amountRupiah,
        receivedValueRupiah: this.valueReceived(invoice.orderedLines, invoice.receiptLines),
      })),
      // R8 reads the period's own allocation, which exists whether or not the
      // period is being closed; it is the report (US-5) that decides when the
      // number is acted on.
      budget,
      approvedExceptions,
    };
  }

  /**
   * What arrived, priced at what was ordered (R7).
   *
   * Received quantity times the *ordered* unit price, never the invoiced one:
   * the question R7 asks is whether the invoice matches the goods, and valuing
   * the goods at the invoice's own prices would answer it with itself.
   * A received commodity with no matching order line contributes nothing,
   * which leaves the invoice looking too high — the direction that gets
   * noticed.
   */
  private valueReceived(
    orderedLines: readonly PurchaseOrderLine[],
    receiptLines: readonly GoodsReceiptLine[],
  ): bigint {
    const priceByIngredient = new Map(
      orderedLines.map((line) => [line.ingredientId, BigInt(line.unitPriceRupiah)]),
    );

    let total = 0n;
    for (const received of receiptLines) {
      const unitPriceRupiah = priceByIngredient.get(received.ingredientId);
      if (unitPriceRupiah === undefined) {
        continue;
      }
      total += multiplyRupiahByQuantity(unitPriceRupiah, parseQuantity(received.receivedQuantity));
    }
    return total;
  }
}

/** The commodity code of a line; its id when the catalogue does not know it. */
function codeOf(line: PurchaseOrderLine, codeById: ReadonlyMap<string, string>): string {
  return codeById.get(line.ingredientId) ?? line.ingredientId;
}

/** The date a line is priced at: its service date, or the run's own day. */
function pricedAt(line: PurchaseOrderLine, ctx: ToolContext): Date {
  return line.serviceDate === null ? ctx.asOf : new Date(`${line.serviceDate}T00:00:00.000Z`);
}

function latest(dates: readonly Date[]): Date {
  return new Date(Math.max(0, ...dates.map((date) => date.getTime())));
}
