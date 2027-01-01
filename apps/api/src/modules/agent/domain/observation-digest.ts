/**
 * What the model is shown of a large tool result (KAN-43 decision 1).
 *
 * Every turn resends the whole conversation, so one 20.000-character answer is
 * paid for again on every turn after it. The live run of 25 December reached
 * 55.026 input tokens a turn that way and died on the per-minute quota.
 *
 * `AgentStep.result` keeps the full answer for the audit and the panel. This is
 * the version that goes into the conversation: totals, and the codes the next
 * step needs. Written by code and never by a model, so a figure in it is still
 * a tool's figure. The live loop and the replay both come through here, which
 * is what keeps a resumed conversation the one the model took part in.
 *
 * Codes are never dropped to save space; amounts, names and examples are.
 *
 * Pure module.
 */

import {
  DraftPeriodReportResultSchema,
  INVOICE_NUMBER_MAX_LENGTH,
  isInvoiceNumber,
  MatchInvoiceResultSchema,
  readWrapped,
  RequestApprovalResultSchema,
  shortenWrapped,
  wrapUntrusted,
  type OutsideText,
} from '@dapurjaga/shared';
import { z } from 'zod';

/** Roughly the most characters one digest may take. */
export const OBSERVATION_CHARACTER_LIMIT = 2_000;

/** A supplier may write as much as it likes; the model reads this much. */
const NOTE_CHARACTER_LIMIT = 300;
const NOTE_LIMIT = 4;

const FAILING_OUTCOMES: readonly string[] = ['HOLD', 'BLOCK', 'REJECT'];

type Digest = (data: unknown) => unknown;

/** The answer as the model reads it, or unchanged when there is no digest. */
export function digestToolResult(toolName: string, data: unknown): unknown {
  const digest = DIGESTS[toolName];
  return digest === undefined ? data : digest(data);
}

/**
 * Parses before digesting, and hands back the original when it does not parse.
 *
 * An answer this module cannot read is not an empty answer, and saying so by
 * silence would be the one way a digest could lie.
 */
function digestWith<T>(schema: z.ZodType<T>, build: (result: T) => unknown): Digest {
  return (data) => {
    const parsed = schema.safeParse(data);
    return parsed.success ? build(parsed.data) : data;
  };
}

/** The most detailed version that fits; the last one is taken as it is. */
function firstThatFits(...versions: readonly unknown[]): unknown {
  return (
    versions.find((version) => JSON.stringify(version).length <= OBSERVATION_CHARACTER_LIMIT) ??
    versions.at(-1)
  );
}

function record<T>(
  rows: readonly T[],
  entryOf: (row: T) => readonly [string, string | number],
): Record<string, string | number> {
  return Object.fromEntries(rows.map(entryOf));
}

/** A bill is named by its number, and a sentence in that place may not stand outside a tag. */
const sourceOf = (source: string, text: string): string =>
  readWrapped(text)?.kind === 'teks_invoice' && !isInvoiceNumber(source) ? 'tagihan' : source;

/** The first few texts, short, and how many more there are. */
function digestTexts(texts: readonly OutsideText[]) {
  return texts.length === 0
    ? {}
    : {
        outsideTexts: texts.slice(0, NOTE_LIMIT).map(({ source, text }) => ({
          source: sourceOf(source, text),
          text: shortenWrapped(text, NOTE_CHARACTER_LIMIT),
        })),
        moreTextCount: Math.max(0, texts.length - NOTE_LIMIT),
      };
}

function unique(values: readonly (string | undefined | null)[]): string[] {
  return [...new Set(values.filter((value) => value !== undefined && value !== null))];
}

// ------------------------------------------------------------- get_menu_plan

const MenuPlanSchema = z.looseObject({
  from: z.string(),
  to: z.string(),
  dayCount: z.number(),
  truncated: z.boolean(),
  days: z.array(
    z.looseObject({
      serviceDate: z.string(),
      portions: z.number(),
      portionGroups: z
        .array(z.looseObject({ groupCode: z.string(), portions: z.number() }))
        .nullish(),
      items: z.array(
        z.looseObject({
          ingredientId: z.string(),
          ingredientCode: z.string().nullable(),
          dish: z.string().nullable(),
        }),
      ),
    }),
  ),
});
type MenuDay = z.infer<typeof MenuPlanSchema>['days'][number];

/** An ingredient without a code keeps its id, so that it is still named. */
function menuCodes(items: MenuDay['items']): string[] {
  return unique(items.map((item) => item.ingredientCode ?? item.ingredientId));
}

function menuDishes(items: MenuDay['items']): Record<string, string[]> {
  return Object.fromEntries(
    groupBy(items, (item) => item.dish ?? 'tanpa nama').map(({ first, rows }) => [
      first.dish ?? 'tanpa nama',
      menuCodes(rows),
    ]),
  );
}

const digestMenuPlan = digestWith(MenuPlanSchema, (result) => {
  const { from, to, dayCount, truncated, days } = result;
  const base = { from, to, dayCount, truncated };
  const portionsOf = (day: MenuDay) => ({
    serviceDate: day.serviceDate,
    portions: day.portions,
    portionGroups: record(day.portionGroups ?? [], (group) => [group.groupCode, group.portions]),
  });
  // Grams stay out of every version: `compute_requirements` does that sum.
  return firstThatFits(
    { ...base, days: days.map((day) => ({ ...portionsOf(day), dishes: menuDishes(day.items) })) },
    {
      ...base,
      days: days.map((day) => ({ ...portionsOf(day), ingredientCodes: menuCodes(day.items) })),
    },
    {
      ...base,
      days: days.map(portionsOf),
      ingredientCodes: menuCodes(days.flatMap((day) => day.items)),
    },
  );
});

// ------------------------------------------------------ compute_requirements

const RequirementsSchema = z.looseObject({
  serviceDates: z.array(z.string()).default([]),
  lineCount: z.number(),
  truncated: z.boolean(),
  lines: z.array(
    z.looseObject({ ingredientCode: z.string(), unit: z.string(), shortfall: z.string() }),
  ),
});

/** Whether a quantity string is anything but zero, without doing arithmetic. */
export function isPositiveQuantity(quantity: string): boolean {
  return /[1-9]/u.test(quantity) && !quantity.startsWith('-');
}

const digestRequirements = digestWith(RequirementsSchema, (result) => {
  const short = result.lines.filter((line) => isPositiveQuantity(line.shortfall));
  const base = {
    serviceDates: result.serviceDates,
    lineCount: result.lineCount,
    truncated: result.truncated,
    shortfallCount: short.length,
  };
  return firstThatFits(
    {
      ...base,
      shortfall: record(short, (line) => [line.ingredientCode, `${line.shortfall} ${line.unit}`]),
      coveredByStock: result.lines
        .filter((line) => !isPositiveQuantity(line.shortfall))
        .map((line) => line.ingredientCode),
    },
    { ...base, shortfall: short.map((line) => line.ingredientCode) },
  );
});

// ------------------------------------------------------------- get_inventory

const InventorySchema = z.looseObject({
  count: z.number(),
  truncated: z.boolean(),
  items: z.array(
    z.looseObject({ ingredientCode: z.string(), unit: z.string(), quantity: z.string() }),
  ),
});

const digestInventory = digestWith(InventorySchema, (result) => {
  const base = { count: result.count, truncated: result.truncated };
  return firstThatFits(
    {
      ...base,
      stock: record(result.items, (item) => [item.ingredientCode, `${item.quantity} ${item.unit}`]),
    },
    {
      ...base,
      inStock: result.items
        .filter((item) => isPositiveQuantity(item.quantity))
        .map((item) => item.ingredientCode),
    },
  );
});

// ------------------------------------------------------------ request_quotes

const RfqSchema = z.looseObject({
  rfqDate: z.string(),
  ingredientCodes: z.array(z.string()),
  skippedIngredients: z.array(z.looseObject({ ingredientCode: z.string(), reason: z.string() })),
  unknownSupplierIds: z.array(z.string()),
  supplierCount: z.number(),
  contactedCount: z.number(),
  suppliers: z.array(
    z.looseObject({
      supplierCode: z.string(),
      status: z.string(),
      portalAnswer: z.string().optional(),
    }),
  ),
});

const digestRfq = digestWith(RfqSchema, (result) => ({
  rfqDate: result.rfqDate,
  ingredientCodes: result.ingredientCodes,
  skippedIngredients: record(result.skippedIngredients, (skipped) => [
    skipped.ingredientCode,
    skipped.reason,
  ]),
  unknownSupplierIds: result.unknownSupplierIds,
  supplierCount: result.supplierCount,
  contactedCount: result.contactedCount,
  // Without the RFQ and supplier ids: no later step takes them from here.
  suppliersByStatus: Object.fromEntries(
    groupBy(result.suppliers, (supplier) => supplier.status).map(({ first, rows }) => [
      first.status,
      rows.map((supplier) => supplier.supplierCode),
    ]),
  ),
  ...digestTexts(
    result.suppliers.flatMap(({ supplierCode, portalAnswer }) =>
      portalAnswer === undefined ? [] : [{ source: supplierCode, text: portalAnswer }],
    ),
  ),
}));

// ------------------------------------------------------------ collect_quotes

const QuotesSchema = z.looseObject({
  ingredientCode: z.string().nullable().default(null),
  quoteCount: z.number(),
  perIngredient: z.array(
    z.looseObject({
      ingredientCode: z.string(),
      awaiting: z.number(),
      expiredOrRejected: z.number(),
      validNow: z.number(),
    }),
  ),
  offers: z.array(z.looseObject({ supplierCode: z.string(), supplierNote: z.string().nullable() })),
});

const digestQuotes = digestWith(QuotesSchema, (result) => {
  // Kept because the prompt asks the model to report a note that gives orders.
  const notes = new Map(
    result.offers.flatMap(({ supplierCode, supplierNote }) =>
      supplierNote === null
        ? []
        : [
            [
              `${supplierCode}\n${supplierNote}`,
              { supplierCode, note: shortenWrapped(supplierNote, NOTE_CHARACTER_LIMIT) },
            ] as const,
          ],
    ),
  );
  const answered = result.perIngredient.filter((tally) => tally.validNow > 0);
  const unanswered = result.perIngredient.filter((tally) => tally.validNow === 0);
  const supplierNotes = [...notes.values()].slice(0, NOTE_LIMIT);
  const base = { ingredientCode: result.ingredientCode, quoteCount: result.quoteCount };
  const noteFields = { supplierNotes, moreNoteCount: notes.size - supplierNotes.length };

  return firstThatFits(
    {
      ...base,
      validOffers: record(answered, (tally) => [tally.ingredientCode, tally.validNow]),
      withoutValidOffer: record(unanswered, (tally) => [
        tally.ingredientCode,
        `${String(tally.awaiting)} ditunggu, ${String(tally.expiredOrRejected)} menolak atau kedaluwarsa`,
      ]),
      ...noteFields,
    },
    {
      ...base,
      ingredientsWithValidOffer: answered.length,
      withoutValidOffer: unanswered.map((tally) => tally.ingredientCode),
      ...noteFields,
    },
  );
});

// -------------------------------------------------------- allocate_suppliers

const AllocationSchema = z.looseObject({
  status: z.string(),
  metrics: z.looseObject({
    supplierCount: z.number(),
    maxShareBasisPoints: z.string(),
    localShareBasisPoints: z.string(),
    totalAmountRupiah: z.string(),
    lineCount: z.number(),
  }),
  poDraftCount: z.number(),
  needsExceptionCount: z.number(),
  unmet: z.array(z.looseObject({ ingredientCode: z.string(), qtyShort: z.string() })),
  forbiddenOfferCount: z.number(),
  noValidOfferIngredients: z.array(z.string()),
  reasons: z.array(
    z.looseObject({
      code: z.string(),
      message: z.string(),
      ingredientCode: z.string().nullable(),
    }),
  ),
  truncated: z.boolean(),
});

const digestAllocation = digestWith(AllocationSchema, (result) => {
  const { metrics } = result;
  const reasons = groupBy(result.reasons, (reason) => reason.code).map((group) => ({
    code: group.first.code,
    count: group.rows.length,
    ingredientCodes: unique(group.rows.map((reason) => reason.ingredientCode)),
    example: group.first.message,
  }));
  // Without the draft ids: every later step means all drafts of the period, and
  // a model holding ids is tempted to check only some of them (KAN-28).
  const base = {
    status: result.status,
    metrics: {
      supplierCount: metrics.supplierCount,
      maxShareBasisPoints: metrics.maxShareBasisPoints,
      localShareBasisPoints: metrics.localShareBasisPoints,
      totalAmountRupiah: metrics.totalAmountRupiah,
      lineCount: metrics.lineCount,
    },
    poDraftCount: result.poDraftCount,
    needsExceptionCount: result.needsExceptionCount,
    unmet: record(result.unmet, (line) => [line.ingredientCode, line.qtyShort]),
    forbiddenOfferCount: result.forbiddenOfferCount,
    noValidOfferIngredients: result.noValidOfferIngredients,
  };
  return firstThatFits(
    { ...base, reasons, truncated: result.truncated },
    {
      ...base,
      reasons: reasons.map(({ code, count, ingredientCodes }) => ({
        code,
        count,
        ingredientCodes,
      })),
      truncated: result.truncated,
    },
  );
});

// ---------------------------------------------------------- check_compliance

const ComplianceSchema = z.looseObject({
  verdict: z.string(),
  counts: z.looseObject({
    PASS: z.number(),
    WARN: z.number(),
    HOLD: z.number(),
    BLOCK: z.number(),
    REJECT: z.number(),
  }),
  truncated: z.boolean(),
  findings: z.array(
    z.looseObject({
      rule: z.string(),
      code: z.string(),
      outcome: z.string(),
      exceptionAllowed: z.boolean(),
      excepted: z.boolean(),
      subject: z.looseObject({
        ingredientCode: z.string().optional(),
        serviceDate: z.string().optional(),
        invoiceId: z.string().optional(),
      }),
      facts: z.record(z.string(), z.unknown()),
    }),
  ),
});
type Finding = z.infer<typeof ComplianceSchema>['findings'][number];

function digestFindings(findings: readonly Finding[]) {
  return groupBy(
    findings,
    ({ rule, code, outcome, exceptionAllowed, excepted }) =>
      `${rule} ${code} ${outcome} ${String(exceptionAllowed)} ${String(excepted)}`,
  ).map(({ first, rows }) => {
    const dates = unique(rows.map((row) => row.subject.serviceDate));
    const invoices = unique(rows.map((row) => row.subject.invoiceId));
    return {
      rule: first.rule,
      code: first.code,
      outcome: first.outcome,
      exceptionAllowed: first.exceptionAllowed,
      excepted: first.excepted,
      count: rows.length,
      ingredientCodes: unique(rows.map((row) => row.subject.ingredientCode)),
      ...(dates.length === 0 ? {} : { serviceDates: dates }),
      ...(invoices.length === 0 ? {} : { invoiceIds: invoices }),
      // One example, keys sorted because Postgres returns them in its own order.
      facts: Object.fromEntries(
        Object.entries(first.facts).sort(([left], [right]) => (left < right ? -1 : 1)),
      ),
    };
  });
}

const digestCompliance = digestWith(ComplianceSchema, (result) => {
  const isFailure = (finding: Finding): boolean =>
    !finding.excepted && FAILING_OUTCOMES.includes(finding.outcome);
  const failures = digestFindings(result.findings.filter(isFailure));
  const warnings = digestFindings(result.findings.filter((finding) => !isFailure(finding)));
  const { PASS, WARN, HOLD, BLOCK, REJECT } = result.counts;
  const base = {
    verdict: result.verdict,
    counts: { PASS, WARN, HOLD, BLOCK, REJECT },
    truncated: result.truncated,
  };
  return firstThatFits(
    {
      ...base,
      failures,
      warnings: warnings.map(({ rule, code, count, ingredientCodes, excepted }) => ({
        ...(excepted ? { excepted } : {}),
        rule,
        code,
        count,
        ingredientCodes,
      })),
    },
    {
      ...base,
      failures: failures.map(({ facts: _facts, ...failure }) => failure),
      warnings: warnings.map(({ rule, code, count, excepted }) => ({
        rule,
        code,
        count,
        ...(excepted ? { excepted } : {}),
      })),
    },
  );
});

// --------------------------------------------- search_catalog, list_suppliers

const CatalogSchema = z.looseObject({
  query: z.string(),
  count: z.number(),
  truncated: z.boolean(),
  priceDate: z.string(),
  items: z.array(
    z.looseObject({
      ingredientCode: z.string(),
      name: z.string(),
      unit: z.string(),
      isPortalMandatory: z.boolean(),
      isProhibited: z.boolean(),
      cheapestMarketplacePriceRupiah: z.string().nullable(),
    }),
  ),
});

const digestCatalog = digestWith(CatalogSchema, (result) => {
  const { items } = result;
  const base = {
    query: result.query,
    count: result.count,
    truncated: result.truncated,
    priceDate: result.priceDate,
  };
  const priceOf = (item: (typeof items)[number]): string =>
    item.cheapestMarketplacePriceRupiah === null
      ? 'tidak dijual'
      : `Rp${item.cheapestMarketplacePriceRupiah}`;
  const flags = {
    portalMandatory: items.filter((item) => item.isPortalMandatory).map((i) => i.ingredientCode),
    prohibited: items.filter((item) => item.isProhibited).map((item) => item.ingredientCode),
  };
  return firstThatFits(
    {
      ...base,
      items: record(items, (item) => [
        item.ingredientCode,
        [
          item.name,
          item.unit,
          priceOf(item),
          ...(item.isPortalMandatory ? ['wajib portal'] : []),
          ...(item.isProhibited ? ['dilarang (R4)'] : []),
        ].join('; '),
      ]),
    },
    { ...base, ...flags, items: record(items, (item) => [item.ingredientCode, priceOf(item)]) },
    {
      ...base,
      prohibited: flags.prohibited,
      items: items.map((item) => item.ingredientCode),
    },
  );
});

const SuppliersSchema = z.looseObject({
  count: z.number(),
  localCount: z.number(),
  truncated: z.boolean(),
  suppliers: z.array(
    z.looseObject({ supplierId: z.string(), supplierCode: z.string(), isLocal: z.boolean() }),
  ),
});

const digestSuppliers = digestWith(SuppliersSchema, (result) => {
  const base = {
    count: result.count,
    localCount: result.localCount,
    truncated: result.truncated,
  };
  const local = result.suppliers.filter((supplier) => supplier.isLocal);
  const nonLocal = result.suppliers.filter((supplier) => !supplier.isLocal);
  const idByCode = (rows: typeof local) =>
    record(rows, (supplier) => [supplier.supplierCode, supplier.supplierId]);
  const ids = (rows: typeof local) => rows.map((supplier) => supplier.supplierId);
  // The ids survive every version: `request_quotes` takes ids, not codes.
  return firstThatFits(
    { ...base, local: idByCode(local), nonLocal: idByCode(nonLocal) },
    { ...base, local: ids(local), nonLocal: ids(nonLocal) },
  );
});

// ------------------------------------------------------------------ plumbing

interface Group<T> {
  first: T;
  rows: T[];
}

/** Rows sharing a key, in the order the keys first appear. */
function groupBy<T>(rows: readonly T[], keyOf: (row: T) => string): Group<T>[] {
  const groups = new Map<string, Group<T>>();
  for (const row of rows) {
    const key = keyOf(row);
    const group = groups.get(key);
    if (group === undefined) {
      groups.set(key, { first: row, rows: [row] });
    } else {
      group.rows.push(row);
    }
  }
  return [...groups.values()];
}

// ------------------------------------------------------------- match_invoice

/** A number as it is, for the next call; anything else a supplier wrote there is text. */
const numberOf = (number: string): string =>
  isInvoiceNumber(number)
    ? number
    : shortenWrapped(wrapUntrusted('teks_invoice', number) ?? '', INVOICE_NUMBER_MAX_LENGTH);

const digestMatches = digestWith(MatchInvoiceResultSchema, ({ invoices, ...counts }) => {
  const rows = invoices.map(({ number, verdict, payableRupiah, reason }) => ({
    nomor: numberOf(number),
    verdict,
    ...(verdict === 'MATCHED' ? { payableRupiah } : { alasan: reason }),
  }));
  const texts = digestTexts(invoices.flatMap(({ outsideTexts }) => outsideTexts ?? []));
  const open = rows.filter(({ verdict }) => verdict !== 'MATCHED');
  return firstThatFits(
    { ...counts, invoices: rows, ...texts },
    { ...counts, belumCocok: open, ...texts },
    { ...counts, belumCocok: open.map(({ nomor, verdict }) => ({ nomor, verdict })), ...texts },
    { ...counts, ...texts },
  );
});

// ---------------------------------------------------------- request_approval

const digestApproval = digestWith(
  RequestApprovalResultSchema,
  ({ outsideTexts = [], ...approval }) => ({ ...approval, ...digestTexts(outsideTexts) }),
);

// ------------------------------------------------------- draft_period_report

/** Most open items named to the model; the stop reason and the report have all. */
const OPEN_ITEM_LIMIT = 20;

const digestReport = digestWith(
  DraftPeriodReportResultSchema,
  ({ openItems, outsideTexts = [], ...figures }) => {
    const rows = openItems.slice(0, OPEN_ITEM_LIMIT).map(({ code, reference, detail }) => ({
      kode: code,
      nomor: numberOf(reference),
      keterangan: detail,
    }));
    const counts = { ...figures, openItemCount: openItems.length };
    const texts = digestTexts(outsideTexts);
    // Open work before words: a long note may not push out what stops the lock.
    return firstThatFits(
      { ...counts, openItems: rows, ...texts },
      { ...counts, openItems: rows, moreTextCount: outsideTexts.length },
      { ...counts, ...texts },
    );
  },
);

const DIGESTS: Readonly<Record<string, Digest | undefined>> = {
  get_menu_plan: digestMenuPlan,
  compute_requirements: digestRequirements,
  get_inventory: digestInventory,
  request_quotes: digestRfq,
  collect_quotes: digestQuotes,
  allocate_suppliers: digestAllocation,
  check_compliance: digestCompliance,
  search_catalog: digestCatalog,
  list_suppliers: digestSuppliers,
  match_invoice: digestMatches,
  request_approval: digestApproval,
  draft_period_report: digestReport,
};
