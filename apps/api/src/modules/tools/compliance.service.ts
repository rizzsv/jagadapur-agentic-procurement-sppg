import { Injectable } from '@nestjs/common';
import {
  buildFunctionDeclaration,
  checkComplianceTool,
  parseQuantity,
  multiplyRupiahByQuantity,
  type AgentPhase,
  type ToolFunctionDeclaration,
  type CheckComplianceArgs,
  type ComplianceSummary,
  type GoodsReceiptLine,
  type PurchaseOrderLine,
} from '@dapurjaga/shared';

import {
  evaluateCompliance,
  summarizeCompliance,
  type ComplianceInput,
  type ComplianceIngredientCost,
  type CompliancePortionGroup,
  type CompliancePurchaseOrder,
  type CompliancePurchaseOrderLine,
  type ComplianceServiceDay,
  type PortionGroup,
} from '../rules/domain/compliance/index.js';
import { RuleConfigError } from '../rules/domain/errors.js';
import type { RuleParams } from '../rules/domain/rule-params.js';
import { RulesService } from '../rules/rules.service.js';

import { ComplianceRepository } from './compliance.repository.js';
import {
  defineTool,
  runFromRegistry,
  type ToolOutcome,
  type ToolRegistryEntry,
} from './tool-registry.js';
import type { ToolContext } from './domain/context.js';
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
    const input =
      args.phase === 'SETTLE'
        ? await this.loadSettleInput(args, ctx)
        : await this.loadSourceInput(args, ctx, config.params);

    const summary = summarizeCompliance(evaluateCompliance(input, config.params));
    await this.repository.recordChecked({
      sppgId: ctx.sppgId,
      periodId: ctx.periodId,
      runId: ctx.runId,
      occurredAt: ctx.asOf,
      phase: args.phase,
      verdict: summary.verdict,
      resultCount: summary.resultCount,
      failedRules: [...new Set(summary.findings.map((finding) => finding.rule))].sort(),
      ruleConfigVersion: ctx.ruleConfigVersion,
    });
    return summary;
  }

  // ------------------------------------------------------------ SOURCE

  private async loadSourceInput(
    args: CheckComplianceArgs,
    ctx: ToolContext,
    params: RuleParams,
  ): Promise<ComplianceInput> {
    const priceZone = await this.repository.findPriceZone(ctx.sppgId);
    if (priceZone === null) {
      throw new ToolError('PERIOD_NOT_FOUND', `Dapur ${ctx.sppgId} tidak ada`);
    }

    const [orders, menuDays, approvedExceptions] = await Promise.all([
      this.repository.findDraftPurchaseOrders(ctx.periodId, args.poDraftIds),
      this.repository.findMenuDays(ctx.periodId),
      this.repository.findApprovedExceptions(ctx.periodId),
    ]);

    const codeById = await this.repository.findIngredientCodes([
      ...new Set([
        ...orders.flatMap((order) => order.lines.map((line) => line.ingredientId)),
        ...menuDays.flatMap((day) =>
          this.readMenuItems(day.items).map((item) => item.ingredientId),
        ),
      ]),
    ]);

    const poDrafts = await Promise.all(
      orders.map(async (order) => this.toDraft({ order, codeById, ctx, priceZone })),
    );

    return {
      phase: 'SOURCE',
      poDrafts,
      serviceDays: this.toServiceDays({ menuDays, poDrafts, codeById, params }),
      localSuppliersByIngredientCode: await this.resolveLocalSuppliers(ctx, poDrafts),
      approvedExceptions,
    };
  }

  private async toDraft(request: {
    order: {
      id: string;
      supplierId: string;
      supplierIsLocal: boolean;
      totalRupiah: bigint;
      lines: PurchaseOrderLine[];
    };
    codeById: Map<string, string>;
    ctx: ToolContext;
    priceZone: number;
  }): Promise<CompliancePurchaseOrder> {
    const { order, codeById, ctx, priceZone } = request;
    const lines = await Promise.all(
      order.lines.map(async (line) => this.toLine({ line, codeById, ctx, priceZone })),
    );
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
  private async toLine(request: {
    line: PurchaseOrderLine;
    codeById: Map<string, string>;
    ctx: ToolContext;
    priceZone: number;
  }): Promise<CompliancePurchaseOrderLine> {
    const { line, codeById, ctx, priceZone } = request;
    const ingredientCode = codeById.get(line.ingredientId) ?? line.ingredientId;
    const at = line.serviceDate === null ? ctx.asOf : new Date(`${line.serviceDate}T00:00:00.000Z`);

    let referencePriceRupiah: bigint | null = null;
    let referencePriceKind: 'HET' | 'HAP' | null = null;
    try {
      const price = await this.rules.getReferencePrice(ingredientCode, priceZone, at);
      referencePriceRupiah = price.priceRupiah;
      referencePriceKind = price.kind;
    } catch (error) {
      if (!(error instanceof RuleConfigError && error.code === 'REFERENCE_PRICE_NOT_FOUND')) {
        throw error;
      }
    }

    return {
      lineId: line.lineId,
      ingredientCode,
      listingName: line.listingName,
      quantityMilli: parseQuantity(line.quantity),
      unitPriceRupiah: BigInt(line.unitPriceRupiah),
      lineTotalRupiah: BigInt(line.lineTotalRupiah),
      channel: line.channel,
      referencePriceRupiah,
      referencePriceKind,
      serviceDate: line.serviceDate,
    };
  }

  /** Menu items as stored, or none at all when the JSON does not validate. */
  private readMenuItems(items: unknown): MenuItem[] {
    const parsed = MenuItemsSchema.safeParse(items);
    return parsed.success ? parsed.data : [];
  }

  /**
   * Which portion group a menu item belongs to (R5).
   *
   * `MenuPlan.items` names the group by its per-portion budget — "8000" — and
   * the groups are named in `RuleConfig`. Matching one against the other is
   * what keeps the figure in one versioned place; a line whose budget matches
   * neither group belongs to no group and is left out of R5 rather than
   * assigned to a default.
   */
  private toPortionGroup(item: MenuItem, params: RuleParams): PortionGroup | null {
    if (item.portionGroupRupiah === undefined) {
      return null;
    }
    const budget = BigInt(item.portionGroupRupiah);
    if (budget === params.ingredientBudgetPerPortion.kelompokA) {
      return 'kelompokA';
    }
    if (budget === params.ingredientBudgetPerPortion.kelompokB) {
      return 'kelompokB';
    }
    return null;
  }

  /**
   * The menu as R5, R6 and R10 read it.
   *
   * Portions per group are split in proportion to how many menu items each
   * group has on that day, and a commodity's cost is attributed to the groups
   * whose items use it. Both are assumptions recorded in the pull request: the
   * menu does not yet record portions per group, and nothing records the
   * operational cost at all, which is why `operationalCostRupiah` stays null
   * and R6 produces nothing.
   *
   * A day whose PO lines are not dated gets no groups, so R5 produces nothing
   * for it. Reporting "within budget" for a cost nobody has attributed would be
   * a rule reporting what it has not measured.
   */
  private toServiceDays(request: {
    menuDays: readonly { serviceDate: Date; portions: number; items: unknown }[];
    poDrafts: readonly CompliancePurchaseOrder[];
    codeById: Map<string, string>;
    params: RuleParams;
  }): ComplianceServiceDay[] {
    const { menuDays, poDrafts, codeById, params } = request;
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
      const items = this.readMenuItems(day.items);
      const portions = BigInt(day.portions);
      const byCode = costByDateAndCode.get(serviceDate);

      return {
        serviceDate,
        portions,
        groups:
          byCode === undefined
            ? []
            : this.toGroups({ items, portions, costByCode: byCode, codeById, params }),
        operationalCostRupiah: null,
      };
    });
  }

  private toGroups(request: {
    items: readonly MenuItem[];
    portions: bigint;
    costByCode: Map<string, bigint>;
    codeById: Map<string, string>;
    params: RuleParams;
  }): CompliancePortionGroup[] {
    const { items, portions, costByCode, codeById, params } = request;
    const codesByGroup = new Map<PortionGroup, Set<string>>();
    for (const item of items) {
      const group = this.toPortionGroup(item, params);
      if (group === null) {
        continue;
      }
      const codes = codesByGroup.get(group) ?? new Set<string>();
      codes.add(codeById.get(item.ingredientId) ?? item.ingredientId);
      codesByGroup.set(group, codes);
    }
    if (codesByGroup.size === 0) {
      return [];
    }

    // Portions split evenly between the groups present, the remainder landing
    // on the first: the menu does not record portions per group yet, and an
    // even split is the assumption that is easiest to replace.
    const groups = [...codesByGroup.keys()].sort();
    const share = portions / BigInt(groups.length);
    const remainder = portions % BigInt(groups.length);

    return groups.map((group, index) => ({
      portionGroup: group,
      portions: share + (index === 0 ? remainder : 0n),
      ingredientCosts: this.toIngredientCosts({
        codes: codesByGroup.get(group) ?? new Set<string>(),
        costByCode,
        codesByGroup,
      }),
    }));
  }

  /**
   * A commodity's cost for one group: its whole cost when only that group uses
   * it, an even split when several do.
   */
  private toIngredientCosts(request: {
    codes: ReadonlySet<string>;
    costByCode: ReadonlyMap<string, bigint>;
    codesByGroup: ReadonlyMap<PortionGroup, Set<string>>;
  }): ComplianceIngredientCost[] {
    const { codes, costByCode, codesByGroup } = request;
    return [...codes]
      .sort()
      .map((ingredientCode) => {
        const total = costByCode.get(ingredientCode) ?? 0n;
        const users = [...codesByGroup.values()].filter((group) =>
          group.has(ingredientCode),
        ).length;
        return {
          ingredientCode,
          costRupiah: users <= 1 ? total : total / BigInt(users),
        };
      })
      .filter((cost) => cost.costRupiah !== 0n);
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
    const entries = await Promise.all(
      codes.map(async (code) => {
        const selling = await this.market.suppliersSelling(localSupplierIds, code);
        return [code, [...selling].sort()] as const;
      }),
    );
    return Object.fromEntries(entries);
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
