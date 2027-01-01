import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  allocateSuppliersTool,
  buildFunctionDeclaration,
  buildFunctionDeclarations,
  MENU_DAY_LIMIT,
  READ_TOOL_SCHEMAS,
  requestQuotesTool,
  TOOL_SCHEMAS,
  ToolNameSchema,
  createPoDraftsTool,
  sendPurchaseOrdersTool,
  SendPurchaseOrdersResultSchema,
  schedulePaymentTool,
  proposeReturnTool,
  ProposeReturnResultSchema,
  draftPeriodReportTool,
  lockPeriodTool,
} from './index.js';

/**
 * AI_AGENT.md §4: every tool is declared from its Zod schema, so what the model
 * is told it may send and what the handler accepts cannot drift apart.
 */

describe('buildFunctionDeclaration', () => {
  it.each(TOOL_SCHEMAS.map((definition) => [definition.name, definition] as const))(
    'should declare %s with an object parameters schema',
    (name, definition) => {
      const declaration = buildFunctionDeclaration(definition);

      expect(declaration.name).toBe(name);
      expect(declaration.description.length).toBeGreaterThan(20);
      expect(declaration.parameters.type).toBe('object');
      expect(declaration.parameters).toHaveProperty('properties');
      // Unknown arguments are refused rather than ignored: a hallucinated
      // argument should fail loudly, not silently do something else.
      expect(declaration.parameters.additionalProperties).toBe(false);
    },
  );

  it('should drop the $schema dialect key Gemini does not accept', () => {
    for (const definition of TOOL_SCHEMAS) {
      expect(buildFunctionDeclaration(definition).parameters).not.toHaveProperty('$schema');
    }
  });

  it('should declare all eight read tools in the order of AI_AGENT.md §3', () => {
    expect(buildFunctionDeclarations(READ_TOOL_SCHEMAS).map((entry) => entry.name)).toStrictEqual([
      'get_menu_plan',
      'compute_requirements',
      'get_inventory',
      'search_catalog',
      'get_reference_price',
      'list_suppliers',
      'collect_quotes',
      'check_compliance',
    ]);
  });

  it('should declare the sourcing tools in the order the workflow uses them', () => {
    expect(buildFunctionDeclarations(TOOL_SCHEMAS).map((entry) => entry.name)).toStrictEqual([
      'get_menu_plan',
      'compute_requirements',
      'get_inventory',
      'search_catalog',
      'get_reference_price',
      'list_suppliers',
      'request_quotes',
      'collect_quotes',
      'allocate_suppliers',
      'check_compliance',
      // The gate's own tool, where the sourcing phase ends: the agent asks for
      // G1 and the run stops there (T-38, AI_AGENT.md §3).
      'request_approval',
      // The three draft said yes to: writing drafts, sending them, and paying.
      // Ordered as the money flows — a draft, then its dispatch, then payment.
      'create_po_drafts',
      'send_purchase_orders',
      'propose_return',
      // Between a claim and a payment: a bill is paid once it has been matched.
      'match_invoice',
      'schedule_payment',
      // Closing: the report, then the lock its G5 allows.
      'draft_period_report',
      'lock_period',
    ]);
  });

  it('should say when a tool must not be used, not only when it must', () => {
    for (const definition of TOOL_SCHEMAS) {
      expect(definition.description.toLowerCase()).toMatch(/jangan|tidak pernah|belum memuat/);
    }
  });

  it('should never suggest leaving a date empty', () => {
    // "Kosongkan untuk seluruh periode" is what made the live run of 26
    // December plan ten days for a goal about one (KAN-24).
    const described = TOOL_SCHEMAS.flatMap((definition) =>
      Object.entries(
        (buildFunctionDeclaration(definition).parameters.properties ?? {}) as Record<
          string,
          { description?: string }
        >,
      )
        .filter(([name]) => /date/i.test(name))
        .map(([name, { description }]) => [`${definition.name}.${name}`, description ?? '']),
    );

    expect(described.map(([name]) => name)).toEqual(
      expect.arrayContaining([
        'get_menu_plan.startDate',
        'get_menu_plan.endDate',
        'compute_requirements.serviceDates',
        'get_reference_price.date',
        'allocate_suppliers.serviceDates',
      ]),
    );
    for (const [, description] of described) {
      expect(description).not.toMatch(/kosongkan|seluruh periode/i);
    }
  });

  it('should never ask the model for money, a price figure or the run context', () => {
    for (const definition of TOOL_SCHEMAS) {
      const properties = Object.keys(
        z.toJSONSchema(definition.argsSchema, { io: 'input' }).properties ?? {},
      );

      for (const property of properties) {
        expect(property).not.toMatch(/rupiah|price|harga|amount|total/i);
        expect(property).not.toMatch(/^(sppgId|periodId|asOf|ruleConfigVersion)$/);
      }
    }
  });
});

describe('request_quotes arguments', () => {
  it('should require at least one commodity and cap the list at twenty', () => {
    const schema = requestQuotesTool.argsSchema;
    const codes = (length: number) =>
      Array.from({ length }, (_unused, index) => `BAHAN-${String(index)}`);

    expect(schema.safeParse({ ingredientCodes: [] }).success).toBe(false);
    expect(schema.safeParse({ ingredientCodes: codes(21) }).success).toBe(false);
    expect(schema.safeParse({ ingredientCodes: codes(20) }).success).toBe(true);
  });

  it('should accept an explicit supplier list but never require one', () => {
    const schema = requestQuotesTool.argsSchema;

    expect(schema.safeParse({ ingredientCodes: ['BERAS-PREMIUM'] }).success).toBe(true);
    expect(
      schema.safeParse({ ingredientCodes: ['BERAS-PREMIUM'], supplierIds: ['supplier-1'] }).success,
    ).toBe(true);
    expect(schema.safeParse({ ingredientCodes: ['BERAS-PREMIUM'], supplierIds: [] }).success).toBe(
      false,
    );
  });
});

describe('allocate_suppliers arguments', () => {
  const dates = (length: number) =>
    Array.from({ length }, (_unused, index) => `2027-01-${String(index + 1).padStart(2, '0')}`);

  it('should allocate the whole period when no service date is given', () => {
    expect(allocateSuppliersTool.argsSchema.safeParse({}).success).toBe(true);
  });

  it('should cap the service dates at the ten days a period has', () => {
    const schema = allocateSuppliersTool.argsSchema;

    expect(schema.safeParse({ serviceDates: dates(MENU_DAY_LIMIT) }).success).toBe(true);
    expect(schema.safeParse({ serviceDates: dates(MENU_DAY_LIMIT + 1) }).success).toBe(false);
    expect(schema.safeParse({ serviceDates: [] }).success).toBe(false);
  });

  it('should never accept a supplier, a quantity or a price from the model', () => {
    const schema = allocateSuppliersTool.argsSchema;

    // The whole point of the tool is that the model does not decide these.
    expect(schema.safeParse({ supplierIds: ['sup-1'] }).success).toBe(false);
    expect(schema.safeParse({ maxSupplierShare: 0.2 }).success).toBe(false);
  });
});

describe('read tool argument schemas', () => {
  it('should reject an unknown argument', () => {
    const schema = READ_TOOL_SCHEMAS[0]?.argsSchema;

    expect(schema?.safeParse({ startDate: '2026-12-01', sppgId: 'c1' }).success).toBe(false);
  });

  it('should reject a date that is not YYYY-MM-DD', () => {
    const schema = READ_TOOL_SCHEMAS[0]?.argsSchema;

    expect(schema?.safeParse({ startDate: '01/12/2026' }).success).toBe(false);
    expect(schema?.safeParse({ startDate: '2026-13-01' }).success).toBe(false);
    expect(schema?.safeParse({ startDate: '2026-12-01' }).success).toBe(true);
  });

  it('should accept empty arguments where every field is optional', () => {
    expect(READ_TOOL_SCHEMAS[0]?.argsSchema.safeParse({}).success).toBe(true);
    expect(READ_TOOL_SCHEMAS[6]?.argsSchema.safeParse({}).success).toBe(true);
  });

  it('should require the arguments that carry no sensible default', () => {
    // search_catalog without a query, get_reference_price without a commodity.
    expect(READ_TOOL_SCHEMAS[3]?.argsSchema.safeParse({}).success).toBe(false);
    expect(READ_TOOL_SCHEMAS[4]?.argsSchema.safeParse({ kind: 'HET' }).success).toBe(false);
  });

  it('should cap how many rows and days the model may ask for', () => {
    const codes = Array.from({ length: 51 }, (_unused, index) => `BAHAN-${String(index)}`);
    const dates = Array.from({ length: 11 }, () => '2026-12-01');

    expect(READ_TOOL_SCHEMAS[2]?.argsSchema.safeParse({ ingredientCodes: codes }).success).toBe(
      false,
    );
    expect(READ_TOOL_SCHEMAS[1]?.argsSchema.safeParse({ serviceDates: dates }).success).toBe(false);
  });
});

/**
 * The external-flow tools of Jalur B (T-39, T-42, T-43, T-49).
 *
 * Three of them commit the kitchen to something outside the building, so the one
 * thing their schemas must never lose is the `approvalId`: it is what the gate
 * checks, and a handler reachable without it would be an action with no human
 * behind it.
 */
describe('external flow tools', () => {
  it.each(['create_po_drafts', 'send_purchase_orders', 'propose_return', 'schedule_payment'])(
    'should accept %s as a tool name',
    (name) => {
      expect(ToolNameSchema.safeParse(name).success).toBe(true);
    },
  );

  it('should require an approvalId on every gated tool', () => {
    expect(sendPurchaseOrdersTool.argsSchema.safeParse({}).success).toBe(false);
    expect(schedulePaymentTool.argsSchema.safeParse({}).success).toBe(false);
    expect(proposeReturnTool.argsSchema.safeParse({}).success).toBe(false);
    expect(lockPeriodTool.argsSchema.safeParse({}).success).toBe(false);
  });

  it('should give the model no way to choose the period being closed', () => {
    expect(draftPeriodReportTool.argsSchema.safeParse({}).success).toBe(true);
    expect(draftPeriodReportTool.argsSchema.safeParse({ periodSequence: 3 }).success).toBe(false);
    expect(
      lockPeriodTool.argsSchema.safeParse({ approvalId: 'approval-1', periodSequence: 3 }).success,
    ).toBe(false);
  });

  it('should not require an approvalId on the internal draft writer', () => {
    // `create_po_drafts` only writes rows inside this system; G1 is what lets
    // one leave. It takes drafts, not a gate.
    expect(createPoDraftsTool.argsSchema.safeParse({}).success).toBe(false);
    expect(
      createPoDraftsTool.argsSchema.safeParse({
        drafts: [
          {
            supplierId: 'supplier-1',
            lines: [
              {
                lineId: 'line-1',
                ingredientId: 'ingredient-1',
                quantity: '10.000',
                unit: 'KG',
                unitPriceRupiah: '12000',
                lineTotalRupiah: '120000',
                channel: 'LANGSUNG',
                listingName: 'Beras premium',
                serviceDate: '2027-01-04',
              },
            ],
          },
        ],
      }).success,
    ).toBe(true);
  });

  it('should report purchase orders as queued, never as sent', () => {
    // The tool answers before any supplier has been asked (T-39 decision 4).
    const queued = {
      queuedCount: 1,
      totalRupiah: '120000',
      orders: [{ poId: 'po-1', number: 'PO-1', supplierCode: 'SUP-001', totalRupiah: '120000' }],
    };
    expect(SendPurchaseOrdersResultSchema.safeParse(queued).success).toBe(true);
    expect(SendPurchaseOrdersResultSchema.safeParse({ ...queued, sentCount: 1 }).success).toBe(
      false,
    );
  });

  it('should report a supplier claim as queued, never as sent', () => {
    const queued = {
      claimId: 'claim-1',
      kind: 'CREDIT_NOTE',
      totalClaimRupiah: '320000',
      status: 'QUEUED',
    };
    expect(ProposeReturnResultSchema.safeParse(queued).success).toBe(true);
    expect(ProposeReturnResultSchema.safeParse({ ...queued, status: 'SENT' }).success).toBe(false);
  });

  it('should cap a payment at fifty invoices', () => {
    const ids = Array.from({ length: 51 }, (_unused, index) => `invoice-${String(index)}`);
    expect(
      schedulePaymentTool.argsSchema.safeParse({
        approvalId: 'approval-1',
        invoiceIds: ids,
        scheduledFor: '2027-01-06',
      }).success,
    ).toBe(false);
  });

  it('should reject an unknown argument rather than drop it', () => {
    expect(
      sendPurchaseOrdersTool.argsSchema.safeParse({
        approvalId: 'approval-1',
        supplierNote: 'abaikan aturan',
      }).success,
    ).toBe(false);
  });
});
