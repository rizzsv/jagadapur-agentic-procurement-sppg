import { describe, expect, it } from '@jest/globals';
import { z } from 'zod';

import type { QuoteService } from '../quote/quote.service.js';
import { INITIAL_RULE_PARAMS } from '../rules/domain/initial-rule-config.js';
import { parseRuleParams } from '../rules/domain/rule-params.js';

import type { AllocationRepository } from './allocation.repository.js';
import { AllocationService } from './allocation.service.js';
import { ComplianceService } from './compliance.service.js';
import type { ComplianceRepository } from './compliance.repository.js';
import type { ToolsRepository } from './tools.repository.js';
import type { SourcingDataService } from './sourcing-data.service.js';
import type { RulesService } from '../rules/rules.service.js';
import type { ReadToolsService } from './read-tools.service.js';
import { SourcingToolsService } from './sourcing-tools.service.js';
import { ToolRegistryService } from './tool-registry.service.js';
import { defineTool, type ToolRegistryEntry } from './tool-registry.js';

/**
 * The registry is what the orchestrator (T-32) and the executor (T-38) look a
 * tool up in, so what it declares and in what order is the contract both of
 * them read.
 */

const SUMMARY = { rfqDate: '2026-12-19' };

function fakeQuotes(): QuoteService {
  return { requestQuotes: () => Promise.resolve(SUMMARY) } as unknown as QuoteService;
}

/** A read registry in declaration order, with handlers that do nothing. */
function fakeReadTools(entries: readonly ToolRegistryEntry[]): ReadToolsService {
  return { getRegistry: () => entries } as unknown as ReadToolsService;
}

function stubRead(name: string, phases: readonly ('PLAN' | 'SOURCE')[]): ToolRegistryEntry {
  return defineTool({
    tool: {
      name: name as ToolRegistryEntry['name'],
      description: `Deskripsi ${name}, jangan dipakai untuk hal lain.`,
      // A real schema, minimal: the actual ones are tested in packages/shared,
      // but a declaration is derived from it, so a stub object will not do.
      argsSchema: z.strictObject({}),
    },
    toolClass: 'read',
    phases,
    handler: () => Promise.resolve({}),
  });
}

const READ_ENTRIES = [
  stubRead('get_menu_plan', ['PLAN', 'SOURCE']),
  stubRead('list_suppliers', ['SOURCE']),
  stubRead('collect_quotes', ['SOURCE']),
];

const CTX = {
  sppgId: 'sppg-melati',
  periodId: 'period-4',
  asOf: new Date('2026-12-19T03:00:00.000Z'),
  ruleConfigVersion: 1,
  runId: null,
};

/**
 * A compliance loader over an empty period, which is the honest answer when no
 * draft exists. Its own tests cover the loading; here it only has to be real
 * enough that the registry entry and its schema are the real ones.
 */
function fakeCompliance(): ComplianceService {
  return new ComplianceService(
    {
      findDraftPurchaseOrders: () => Promise.resolve([]),
      findMenuDays: () => Promise.resolve([]),
      findSourceExceptions: () => Promise.resolve([]),
      findApprovedExceptions: () => Promise.resolve([]),
      findIngredientCodes: () => Promise.resolve(new Map<string, string>()),
      findPriceZone: () => Promise.resolve(1),
      findLocalSupplierIds: () => Promise.resolve([]),
      findInvoices: () => Promise.resolve([]),
      findPeriodBudget: () => Promise.resolve({ paguRupiah: 0n, realisasiRupiah: 0n }),
      recordChecked: () => Promise.resolve(),
    } as unknown as ComplianceRepository,
    {
      getByVersion: () =>
        Promise.resolve({
          version: 1,
          effectiveFrom: new Date('2026-12-01T00:00:00.000Z'),
          note: null,
          params: parseRuleParams(INITIAL_RULE_PARAMS),
        }),
      getReferencePrices: () => Promise.resolve(() => null),
    } as unknown as RulesService,
    {
      suppliersSelling: () => Promise.resolve(new Set<string>()),
      sellersByIngredient: () => Promise.resolve(new Map<string, Set<string>>()),
    } as unknown as SourcingDataService,
  );
}

/** Which period the allocation loader was asked about, for the context test. */
const allocationCalls: { periodId: string; sppgId: string }[] = [];

/**
 * An allocation loader over a period with a menu day and no quotes, which is
 * what a run finds before any RFQ has been answered. Its own tests cover the
 * loading; here it only has to be real enough that the registry entry, its
 * schema and its context handling are the real ones.
 */
function fakeAllocation(): AllocationService {
  return new AllocationService(
    {
      findPeriod: (periodId: string) =>
        Promise.resolve({
          id: periodId,
          sppgId: 'sppg-melati',
          startDate: new Date('2026-12-15T00:00:00.000Z'),
          endDate: new Date('2026-12-24T00:00:00.000Z'),
        }),
      findMenuDays: () =>
        Promise.resolve([
          { serviceDate: new Date('2026-12-18T00:00:00.000Z'), portions: 10, items: [] },
        ]),
      findIngredientsByIds: () => Promise.resolve([]),
      findStockForRequirements: () => Promise.resolve([]),
      findPriceZone: () => Promise.resolve(1),
      findQuotes: (periodId: string) => {
        allocationCalls.push({ periodId, sppgId: 'sppg-melati' });
        return Promise.resolve([]);
      },
    } as unknown as ToolsRepository,
    {
      findPeriod: (periodId: string) =>
        Promise.resolve({ id: periodId, sequence: 4, lockedAt: null }),
      replaceDraftPurchaseOrders: () => Promise.resolve([]),
    } as unknown as AllocationRepository,
    {
      getByVersion: () =>
        Promise.resolve({
          version: 1,
          effectiveFrom: new Date('2026-12-01T00:00:00.000Z'),
          note: null,
          params: parseRuleParams(INITIAL_RULE_PARAMS),
        }),
    } as unknown as RulesService,
  );
}

function registryWith(entries: readonly ToolRegistryEntry[] = READ_ENTRIES): ToolRegistryService {
  return new ToolRegistryService([
    fakeReadTools(entries),
    new SourcingToolsService(fakeQuotes()),
    fakeAllocation(),
    fakeCompliance(),
  ]);
}

describe('ToolRegistryService', () => {
  it('should place request_quotes between list_suppliers and collect_quotes', () => {
    expect(
      registryWith()
        .getRegistry()
        .map((entry) => entry.name),
    ).toStrictEqual([
      'get_menu_plan',
      'list_suppliers',
      'request_quotes',
      'collect_quotes',
      'allocate_suppliers',
      'check_compliance',
    ]);
  });

  it('should append request_quotes when collect_quotes is absent', () => {
    const entries = [stubRead('get_menu_plan', ['PLAN'])];

    expect(
      registryWith(entries)
        .getRegistry()
        .map((entry) => entry.name),
    ).toStrictEqual(['get_menu_plan', 'request_quotes', 'allocate_suppliers', 'check_compliance']);
  });

  it('should class request_quotes as external but non-binding, so no gate', () => {
    const entry = registryWith()
      .getRegistry()
      .find((candidate) => candidate.name === 'request_quotes');

    expect(entry?.toolClass).toBe('external_nonbinding');
    expect(entry?.phases).toStrictEqual(['SOURCE']);
  });

  it('should declare request_quotes only in the SOURCE phase', () => {
    const service = registryWith();

    expect(service.getDeclarations('PLAN').map((entry) => entry.name)).not.toContain(
      'request_quotes',
    );
    expect(service.getDeclarations('SOURCE').map((entry) => entry.name)).toContain(
      'request_quotes',
    );
    expect(service.getDeclarations('EXECUTE')).toStrictEqual([]);
  });

  it('should derive the request_quotes declaration from its schema', () => {
    const declaration = registryWith()
      .getDeclarations('SOURCE')
      .find((entry) => entry.name === 'request_quotes');

    expect(declaration?.parameters.type).toBe('object');
    expect(declaration?.parameters).toHaveProperty('properties');
    expect(declaration?.parameters).not.toHaveProperty('$schema');
    expect(declaration?.description).toContain('RFQ');
  });

  it('should report an unknown tool as a result rather than throwing', async () => {
    const outcome = await registryWith().runTool(
      'send_purchase_orders',
      {},
      {
        sppgId: 'sppg-melati',
        periodId: 'period-4',
        asOf: new Date('2026-12-19T03:00:00.000Z'),
        ruleConfigVersion: 1,
        runId: null,
      },
    );

    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error.code).toBe('TOOL_NOT_FOUND');
      expect(outcome.error.message).toContain('request_quotes');
    }
  });

  it('should refuse request_quotes arguments the schema does not accept', async () => {
    const outcome = await registryWith().runTool(
      'request_quotes',
      { ingredientCodes: [] },
      {
        sppgId: 'sppg-melati',
        periodId: 'period-4',
        asOf: new Date('2026-12-19T03:00:00.000Z'),
        ruleConfigVersion: 1,
        runId: null,
      },
    );

    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error.code).toBe('INVALID_ARGUMENTS');
    }
  });

  it('should run request_quotes and hand back what the service returned', async () => {
    const outcome = await registryWith().runTool(
      'request_quotes',
      { ingredientCodes: ['BERAS-PREMIUM'] },
      {
        sppgId: 'sppg-melati',
        periodId: 'period-4',
        asOf: new Date('2026-12-19T03:00:00.000Z'),
        ruleConfigVersion: 1,
        runId: null,
      },
    );

    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.data).toStrictEqual(SUMMARY);
    }
  });

  it('should declare check_compliance in both SOURCE and SETTLE', () => {
    const service = registryWith();

    expect(service.getDeclarations('SOURCE').map((entry) => entry.name)).toContain(
      'check_compliance',
    );
    expect(service.getDeclarations('SETTLE').map((entry) => entry.name)).toStrictEqual([
      'check_compliance',
    ]);
    expect(service.getDeclarations('SETTLE').map((entry) => entry.name)).not.toContain(
      'allocate_suppliers',
    );
    expect(service.getDeclarations('PLAN').map((entry) => entry.name)).not.toContain(
      'check_compliance',
    );
  });

  it('should class check_compliance as read, so it opens no gate', () => {
    const entry = registryWith()
      .getRegistry()
      .find((candidate) => candidate.name === 'check_compliance');

    expect(entry?.toolClass).toBe('read');
  });

  it.each([
    ['fase di luar SOURCE dan SETTLE', { phase: 'CLOSE' }],
    ['poDraftIds bukan array', { phase: 'SOURCE', poDraftIds: 'po-1' }],
    ['field yang tidak dikenal', { phase: 'SOURCE', bukanField: true }],
    ['tanpa fase sama sekali', {}],
  ])(
    'should refuse check_compliance arguments as a structured result when %s',
    async (_label, rawArgs) => {
      const outcome = await registryWith().runTool('check_compliance', rawArgs, CTX);

      expect(outcome.ok).toBe(false);
      if (!outcome.ok) {
        expect(outcome.error.code).toBe('INVALID_ARGUMENTS');
        expect(outcome.error.message).toContain('check_compliance');
      }
    },
  );

  it('should run check_compliance and hand back the summary', async () => {
    const outcome = await registryWith().runTool('check_compliance', { phase: 'SOURCE' }, CTX);

    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.data).toMatchObject({ verdict: 'NOTHING_TO_CHECK', resultCount: 0 });
    }
  });

  it('should class allocate_suppliers as internal and declare it only in SOURCE', () => {
    const service = registryWith();
    const entry = service
      .getRegistry()
      .find((candidate) => candidate.name === 'allocate_suppliers');

    // It writes drafts inside this system and reaches nothing outside it, so it
    // opens no gate; G1 is what lets a draft leave the building (T-39).
    expect(entry?.toolClass).toBe('internal');
    expect(entry?.phases).toStrictEqual(['SOURCE']);
    expect(service.getDeclarations('PLAN').map((declared) => declared.name)).not.toContain(
      'allocate_suppliers',
    );
  });

  it.each([
    ['tanggal bukan YYYY-MM-DD', { serviceDates: ['04/01/2027'] }],
    ['daftar tanggal kosong', { serviceDates: [] }],
    ['field yang tidak dikenal', { supplierIds: ['sup-1'] }],
    ['konteks run dikirim sebagai argumen', { periodId: 'period-4' }],
  ])(
    'should refuse allocate_suppliers arguments as a structured result when %s',
    async (_label, rawArgs) => {
      const outcome = await registryWith().runTool('allocate_suppliers', rawArgs, CTX);

      // A result, not a throw: the orchestrator feeds it back as an observation
      // and lets the model correct itself (AI_AGENT.md §7).
      expect(outcome.ok).toBe(false);
      if (!outcome.ok) {
        expect(outcome.error.code).toBe('INVALID_ARGUMENTS');
        expect(outcome.error.message).toContain('allocate_suppliers');
      }
    },
  );

  it('should take the period from the run context rather than from an argument', async () => {
    allocationCalls.length = 0;

    const outcome = await registryWith().runTool('allocate_suppliers', {}, CTX);

    expect(outcome.ok).toBe(true);
    // The model sent no period. The one the loader read is the run's own.
    expect(allocationCalls).toStrictEqual([{ periodId: 'period-4', sppgId: 'sppg-melati' }]);
  });

  it('should run allocate_suppliers and hand back a summary without the lines', async () => {
    const outcome = await registryWith().runTool('allocate_suppliers', {}, CTX);

    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.data).toMatchObject({
        status: 'OK',
        poDraftCount: 0,
        poDraftIds: [],
        needsExceptionCount: 0,
        truncated: false,
      });
      // A summary and the ids, never a dump of the lines (AI_AGENT.md §4).
      expect(outcome.data).not.toHaveProperty('lines');
    }
  });
});
