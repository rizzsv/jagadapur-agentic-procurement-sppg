/**
 * The JSON test-case format for the rule engine (T-29 decision 8, T-30).
 *
 * A case is one file in `cases/`. The table-driven test reads every file in
 * that folder, validates it here, runs `evaluateCompliance` and compares the
 * results against `expected` — so a new case is a new JSON file and nothing
 * else. That is the whole point: Abiyi's extra cases (T-30, KAN-17) plug into
 * this without touching TypeScript, and a case that is malformed fails with a
 * Zod message naming the field rather than a confusing assertion.
 *
 * Money and portions are strings and quantities are 3-decimal strings, for the
 * same reason they are strings everywhere else: `bigint` has no JSON form and a
 * JSON number silently loses precision past 2^53 (BACKEND.md §2.4).
 *
 * The format is forgiving where a default is unambiguous and strict everywhere
 * else: `strictObject` throughout, so a misspelled key is an error instead of a
 * field that quietly does nothing. The conveniences are documented in
 * `TESTING.md` §3.
 *
 * Pure module: schemas and conversion only.
 */

import {
  multiplyRupiahByQuantity,
  parseQuantity,
  parseRupiah,
  ReferencePriceKindSchema,
  RuleCodeSchema,
  RuleOutcomeSchema,
  RuleSubjectSchema,
} from '@dapurjaga/shared';
import { z } from 'zod';

import { INITIAL_RULE_PARAMS } from '../../initial-rule-config.js';
import { parseRuleParams, type RuleParams } from '../../rule-params.js';
import type { ComplianceInput, CompliancePurchaseOrderLine } from '../types.js';

/** Rupiah: digits, optionally negative (a variance can be negative). */
const RupiahStringSchema = z.string().regex(/^-?\d+$/, 'Nominal rupiah harus string angka bulat');

/** A quantity with up to three decimals, e.g. "12.345". */
const QuantityStringSchema = z
  .string()
  .regex(/^-?\d+(\.\d{1,3})?$/, 'Jumlah harus angka dengan maksimal 3 desimal');

/** Portions: a whole count, as a string so it reads like every other figure. */
const CountStringSchema = z.string().regex(/^\d+$/, 'Jumlah porsi harus string angka bulat');

const ChannelSchema = z.enum(['PORTAL_WAJIB', 'LOKAPASAR', 'LANGSUNG']);
const PortionGroupSchema = z.enum(['kelompokA', 'kelompokB']);

const LineSchema = z.strictObject({
  lineId: z.string().min(1),
  ingredientCode: z.string().min(1),
  /** Defaults to null: a line not sourced from a listing has no listing name. */
  listingName: z.string().nullable().default(null),
  quantity: QuantityStringSchema.default('1.000'),
  unitPriceRupiah: RupiahStringSchema,
  /** Defaults to `unitPrice x quantity`, the way the solver would compute it. */
  lineTotalRupiah: RupiahStringSchema.optional(),
  /** Defaults to the open market, which is what most commodities use. */
  channel: ChannelSchema.default('LANGSUNG'),
  /** Null means no HET/HAP is on file, which is R1's `NO_REFERENCE_PRICE`. */
  referencePriceRupiah: RupiahStringSchema.nullable().default(null),
  referencePriceKind: ReferencePriceKindSchema.nullable().default(null),
  serviceDate: z.iso.date().nullable().default(null),
});

const PurchaseOrderSchema = z.strictObject({
  poDraftId: z.string().min(1),
  supplierId: z.string().min(1),
  supplierIsLocal: z.boolean().default(false),
  /** Defaults to the sum of the line totals, so most cases can omit it. */
  totalRupiah: RupiahStringSchema.optional(),
  lines: z.array(LineSchema).default([]),
});

const IngredientCostSchema = z.strictObject({
  ingredientCode: z.string().min(1),
  costRupiah: RupiahStringSchema,
});

const PortionGroupEntrySchema = z.strictObject({
  portionGroup: PortionGroupSchema,
  portions: CountStringSchema,
});

const ServiceDaySchema = z.strictObject({
  serviceDate: z.iso.date(),
  portions: CountStringSchema,
  /**
   * The day's portion split (R5).
   *
   * `null` is a case in its own right and not a shorthand for "none": it is
   * what `MenuPlan.portionGroups` reads as when the menu does not record the
   * split, and R5 has to report that it cannot judge the day rather than
   * assuming an even division. The default is `null` so a fixture for another
   * rule need not think about it.
   */
  groups: z.array(PortionGroupEntrySchema).nullable().default(null),
  /** The day's whole ingredient cost from the drafts, per commodity (R5). */
  ingredientCosts: z.array(IngredientCostSchema).default([]),
  /** Null means not recorded, which R6 reports as no result at all. */
  operationalCostRupiah: RupiahStringSchema.nullable().default(null),
});

const InvoiceSchema = z.strictObject({
  invoiceId: z.string().min(1),
  poDraftId: z.string().min(1),
  supplierId: z.string().min(1),
  amountRupiah: RupiahStringSchema,
  receivedValueRupiah: RupiahStringSchema,
});

const BudgetSchema = z.strictObject({
  paguRupiah: RupiahStringSchema,
  realisasiRupiah: RupiahStringSchema,
});

const ApprovedExceptionSchema = z.strictObject({
  rule: RuleCodeSchema,
  subject: RuleSubjectSchema,
  approvalId: z.string().min(1).default('approval-uji'),
});

const SourceInputSchema = z.strictObject({
  phase: z.literal('SOURCE'),
  poDrafts: z.array(PurchaseOrderSchema).default([]),
  serviceDays: z.array(ServiceDaySchema).default([]),
  localSuppliersByIngredientCode: z.record(z.string(), z.array(z.string())).default({}),
  approvedExceptions: z.array(ApprovedExceptionSchema).default([]),
});

const SettleInputSchema = z.strictObject({
  phase: z.literal('SETTLE'),
  invoices: z.array(InvoiceSchema).default([]),
  budget: BudgetSchema.optional(),
  approvedExceptions: z.array(ApprovedExceptionSchema).default([]),
});

const InputSchema = z.discriminatedUnion('phase', [SourceInputSchema, SettleInputSchema]);

/**
 * Parameters to override, merged over version 1 (`INITIAL_RULE_PARAMS`).
 *
 * A case that needs fifteen suppliers writes `{ "minSuppliers": 2 }` rather
 * than restating all nine parameters; a case about a boundary writes only the
 * boundary it is about. The merged result is validated by `parseRuleParams`,
 * the same schema the API validates a database row with, so a case cannot test
 * against parameters the system would refuse to load.
 */
const ParamsOverrideSchema = z
  .strictObject({
    minSuppliers: z.number().int().min(1).optional(),
    maxSupplierShare: z.number().optional(),
    localSupplierTarget: z.number().optional(),
    invoiceTolerance: z.number().optional(),
    maxPortionsPerDay: z.number().int().min(1).optional(),
    ingredientBudgetPerPortion: z
      .strictObject({
        kelompokA: RupiahStringSchema.optional(),
        kelompokB: RupiahStringSchema.optional(),
      })
      .optional(),
    maxOperationalPerPortion: RupiahStringSchema.optional(),
    forbiddenItems: z.array(z.string()).optional(),
    mandatoryPortalItems: z.array(z.string()).optional(),
  })
  .optional();

/**
 * One expected finding.
 *
 * `excepted` defaults to false, which is the case that matters most often; a
 * case about a G2 waiver states `true` explicitly. `subject` is optional: most
 * cases care that R4 rejected *this line*, which the code and the single line
 * already pin, and stating a subject is for cases where which subject is the
 * point.
 */
const ExpectedResultSchema = z.strictObject({
  rule: RuleCodeSchema,
  outcome: RuleOutcomeSchema,
  code: z.string().min(1),
  excepted: z.boolean().default(false),
  subject: RuleSubjectSchema.optional(),
});

export const ComplianceCaseSchema = z.strictObject({
  name: z.string().min(1),
  /** The rule the case is about, which is also the file-name prefix. */
  rule: RuleCodeSchema,
  description: z.string().min(1),
  params: ParamsOverrideSchema,
  input: InputSchema,
  /**
   * The results expected, in order, for the rules named here.
   *
   * Compared as the complete list for *those rules only*: a case about R4 is
   * not broken by R1 also having an opinion on the same line. Every rule the
   * case does mention is compared exhaustively, so a case cannot pass by
   * matching one of three findings.
   */
  expected: z.array(ExpectedResultSchema).min(1),
});

export type ComplianceCase = z.infer<typeof ComplianceCaseSchema>;
export type ComplianceCaseJson = z.input<typeof ComplianceCaseSchema>;
export type ExpectedResult = z.infer<typeof ExpectedResultSchema>;

function toLine(line: z.output<typeof LineSchema>): CompliancePurchaseOrderLine {
  const quantityMilli = parseQuantity(line.quantity);
  const unitPriceRupiah = parseRupiah(line.unitPriceRupiah);
  return {
    lineId: line.lineId,
    ingredientCode: line.ingredientCode,
    listingName: line.listingName,
    quantityMilli,
    unitPriceRupiah,
    lineTotalRupiah:
      line.lineTotalRupiah === undefined
        ? multiplyRupiahByQuantity(unitPriceRupiah, quantityMilli)
        : parseRupiah(line.lineTotalRupiah),
    channel: line.channel,
    referencePriceRupiah:
      line.referencePriceRupiah === null ? null : parseRupiah(line.referencePriceRupiah),
    referencePriceKind: line.referencePriceKind,
    serviceDate: line.serviceDate,
  };
}

/** The case's `input`, with every string turned into the `bigint` it stands for. */
export function toComplianceInput(parsed: ComplianceCase): ComplianceInput {
  const input = parsed.input;

  if (input.phase === 'SETTLE') {
    return {
      phase: 'SETTLE',
      invoices: input.invoices.map((invoice) => ({
        invoiceId: invoice.invoiceId,
        poDraftId: invoice.poDraftId,
        supplierId: invoice.supplierId,
        amountRupiah: parseRupiah(invoice.amountRupiah),
        receivedValueRupiah: parseRupiah(invoice.receivedValueRupiah),
      })),
      ...(input.budget === undefined
        ? {}
        : {
            budget: {
              paguRupiah: parseRupiah(input.budget.paguRupiah),
              realisasiRupiah: parseRupiah(input.budget.realisasiRupiah),
            },
          }),
      approvedExceptions: input.approvedExceptions,
    };
  }

  return {
    phase: 'SOURCE',
    poDrafts: input.poDrafts.map((draft) => {
      const lines = draft.lines.map(toLine);
      return {
        poDraftId: draft.poDraftId,
        supplierId: draft.supplierId,
        supplierIsLocal: draft.supplierIsLocal,
        totalRupiah:
          draft.totalRupiah === undefined
            ? lines.reduce((sum, line) => sum + line.lineTotalRupiah, 0n)
            : parseRupiah(draft.totalRupiah),
        lines,
      };
    }),
    serviceDays: input.serviceDays.map((day) => ({
      serviceDate: day.serviceDate,
      portions: BigInt(day.portions),
      groups:
        day.groups === null
          ? null
          : day.groups.map((group) => ({
              portionGroup: group.portionGroup,
              portions: BigInt(group.portions),
            })),
      ingredientCosts: day.ingredientCosts.map((cost) => ({
        ingredientCode: cost.ingredientCode,
        costRupiah: parseRupiah(cost.costRupiah),
      })),
      operationalCostRupiah:
        day.operationalCostRupiah === null ? null : parseRupiah(day.operationalCostRupiah),
    })),
    localSuppliersByIngredientCode: input.localSuppliersByIngredientCode,
    approvedExceptions: input.approvedExceptions,
  };
}

/** The case's parameters: version 1, with the case's overrides merged in. */
export function toRuleParams(parsed: ComplianceCase): RuleParams {
  const override = parsed.params ?? {};
  return parseRuleParams({
    ...INITIAL_RULE_PARAMS,
    ...override,
    ingredientBudgetPerPortion: {
      ...INITIAL_RULE_PARAMS.ingredientBudgetPerPortion,
      ...(override.ingredientBudgetPerPortion ?? {}),
    },
  });
}
