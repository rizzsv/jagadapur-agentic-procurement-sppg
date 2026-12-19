/**
 * What the JSON cases cannot state (T-29).
 *
 * The fixture format says "this input produces these findings", which covers
 * every rule's own behaviour. Four things do not fit that shape and are tested
 * here:
 *
 *  - **Determinism** — the same input with its rows shuffled must produce an
 *    identical array, order and contents (NFR-3).
 *  - **Exception semantics** — that a waiver marks rather than removes, and
 *    that it does not leak onto a neighbouring subject.
 *  - **Facts** — the numbers the G2 card renders, which the fixture format
 *    deliberately does not compare so a case stays readable.
 *  - **Nothing at all** — a rule that produces no result, which `expected`
 *    cannot express because it requires at least one entry.
 */

import { describe, expect, it } from '@jest/globals';
import type { ApprovedException, RuleResult } from '@dapurjaga/shared';

import { INITIAL_RULE_PARAMS } from '../initial-rule-config.js';
import { parseRuleParams, type RuleParams } from '../rule-params.js';

import { evaluateCompliance } from './evaluate.js';
import { computeCarryover } from './r8-carryover.js';
import type {
  ComplianceServiceDay,
  CompliancePurchaseOrder,
  ComplianceSourceInput,
} from './types.js';

const params: RuleParams = parseRuleParams(INITIAL_RULE_PARAMS);

function line(overrides: {
  lineId: string;
  ingredientCode?: string;
  unitPriceRupiah?: bigint;
  referencePriceRupiah?: bigint | null;
  channel?: 'PORTAL_WAJIB' | 'LOKAPASAR' | 'LANGSUNG';
  listingName?: string | null;
}): CompliancePurchaseOrder['lines'][number] {
  return {
    lineId: overrides.lineId,
    ingredientCode: overrides.ingredientCode ?? 'BAWANG-MERAH',
    listingName: overrides.listingName ?? null,
    quantityMilli: 1_000n,
    unitPriceRupiah: overrides.unitPriceRupiah ?? 30_000n,
    lineTotalRupiah: overrides.unitPriceRupiah ?? 30_000n,
    channel: overrides.channel ?? 'LANGSUNG',
    referencePriceRupiah:
      overrides.referencePriceRupiah === undefined ? 32_000n : overrides.referencePriceRupiah,
    referencePriceKind: 'HAP',
    serviceDate: null,
  };
}

function draft(
  poDraftId: string,
  supplierId: string,
  lines: CompliancePurchaseOrder['lines'],
  isLocal = true,
): CompliancePurchaseOrder {
  return {
    poDraftId,
    supplierId,
    supplierIsLocal: isLocal,
    totalRupiah: lines.reduce((sum, item) => sum + item.lineTotalRupiah, 0n),
    lines,
  };
}

function sourceInput(overrides: Partial<ComplianceSourceInput> = {}): ComplianceSourceInput {
  return {
    phase: 'SOURCE',
    poDrafts: [],
    serviceDays: [],
    localSuppliersByIngredientCode: {},
    approvedExceptions: [],
    ...overrides,
  };
}

function day(overrides: Partial<ComplianceServiceDay> = {}): ComplianceServiceDay {
  return {
    serviceDate: '2026-12-16',
    portions: 1_000n,
    groups: [],
    operationalCostRupiah: null,
    ...overrides,
  };
}

/** Every finding's identity, for comparing two runs. */
function fingerprint(results: readonly RuleResult[]): string {
  return JSON.stringify(results);
}

describe('evaluateCompliance', () => {
  describe('determinisme', () => {
    const drafts: CompliancePurchaseOrder[] = [
      draft('po-3', 'sup-03', [
        line({ lineId: 'l-3a', unitPriceRupiah: 40_000n }),
        line({ lineId: 'l-3b' }),
      ]),
      draft('po-1', 'sup-01', [line({ lineId: 'l-1a' })]),
      draft('po-2', 'sup-02', [
        line({ lineId: 'l-2b', ingredientCode: 'BERAS-PREMIUM', channel: 'LOKAPASAR' }),
        line({ lineId: 'l-2a', ingredientCode: 'MINYAKITA-1L' }),
      ]),
    ];
    const days: ComplianceServiceDay[] = [
      day({ serviceDate: '2026-12-18', portions: 3_500n }),
      day({ serviceDate: '2026-12-16', portions: 2_000n, operationalCostRupiah: 9_000_000n }),
    ];

    it('should produce an identical result array when the input rows are shuffled', () => {
      const straight = evaluateCompliance(
        sourceInput({ poDrafts: drafts, serviceDays: days }),
        params,
      );
      const shuffled = evaluateCompliance(
        sourceInput({
          poDrafts: [...drafts].reverse(),
          serviceDays: [...days].reverse(),
        }),
        params,
      );

      expect(fingerprint(shuffled)).toBe(fingerprint(straight));
      expect(straight.length).toBeGreaterThan(5);
    });

    it('should produce an identical result array when the same input is evaluated twice', () => {
      const input = sourceInput({ poDrafts: drafts, serviceDays: days });
      expect(fingerprint(evaluateCompliance(input, params))).toBe(
        fingerprint(evaluateCompliance(input, params)),
      );
    });

    it('should order the results by rule number rather than by rule code when R10 is present', () => {
      const results = evaluateCompliance(
        sourceInput({ poDrafts: drafts, serviceDays: days }),
        params,
      );
      const rules = [...new Set(results.map((result) => result.rule))];
      expect(rules).toStrictEqual(['R1', 'R2', 'R3', 'R4', 'R6', 'R9', 'R10']);
    });

    it('should sort facts by key so two runs serialise identically', () => {
      const [first] = evaluateCompliance(
        sourceInput({ poDrafts: [draft('po-1', 'sup-01', [line({ lineId: 'l-1' })])] }),
        params,
      );
      const keys = Object.keys(first?.facts ?? {});
      expect(keys).toStrictEqual([...keys].sort());
    });
  });

  describe('pengecualian G2', () => {
    const blockedDraft = draft('po-1', 'sup-01', [
      line({ lineId: 'l-1', unitPriceRupiah: 40_000n }),
      line({ lineId: 'l-2', unitPriceRupiah: 41_000n }),
    ]);
    const exceptionForFirstLine: ApprovedException = {
      rule: 'R1',
      subject: {
        poDraftId: 'po-1',
        lineId: 'l-1',
        supplierId: 'sup-01',
        ingredientCode: 'BAWANG-MERAH',
      },
      approvalId: 'approval-g2-01',
    };

    it('should mark the covered result without removing it when a G2 exception applies', () => {
      const results = evaluateCompliance(
        sourceInput({ poDrafts: [blockedDraft], approvedExceptions: [exceptionForFirstLine] }),
        params,
      );
      const r1 = results.filter((result) => result.rule === 'R1');

      expect(r1).toHaveLength(2);
      expect(
        r1.map((result) => ({ lineId: result.subject.lineId, excepted: result.excepted })),
      ).toStrictEqual([
        { lineId: 'l-1', excepted: true },
        { lineId: 'l-2', excepted: false },
      ]);
      expect(r1.every((result) => result.outcome === 'BLOCK')).toBe(true);
    });

    it('should leave a neighbouring line untouched when the exception names one line', () => {
      const results = evaluateCompliance(
        sourceInput({ poDrafts: [blockedDraft], approvedExceptions: [exceptionForFirstLine] }),
        params,
      );
      const neighbour = results.find((result) => result.subject.lineId === 'l-2');
      expect(neighbour?.excepted).toBe(false);
    });

    it('should ignore an exception for a rule that allows none when R4 names the same line', () => {
      const results = evaluateCompliance(
        sourceInput({
          poDrafts: [
            draft('po-1', 'sup-01', [line({ lineId: 'l-1', ingredientCode: 'MINYAKITA-1L' })]),
          ],
          approvedExceptions: [
            {
              rule: 'R4',
              subject: {
                poDraftId: 'po-1',
                lineId: 'l-1',
                supplierId: 'sup-01',
                ingredientCode: 'MINYAKITA-1L',
              },
              approvalId: 'approval-g2-palsu',
            },
          ],
        }),
        params,
      );
      const r4 = results.find((result) => result.rule === 'R4');

      expect(r4?.outcome).toBe('REJECT');
      expect(r4?.excepted).toBe(false);
      expect(r4?.exceptionAllowed).toBe(false);
    });

    it('should ignore an exception for R2 when the share cap is breached', () => {
      const results = evaluateCompliance(
        sourceInput({
          poDrafts: [draft('po-1', 'sup-01', [line({ lineId: 'l-1' })])],
          approvedExceptions: [
            { rule: 'R2', subject: { supplierId: 'sup-01' }, approvalId: 'approval-g2-palsu' },
          ],
        }),
        params,
      );
      const share = results.find((result) => result.code === 'SUPPLIER_SHARE_ABOVE_CAP');

      expect(share?.outcome).toBe('HOLD');
      expect(share?.excepted).toBe(false);
    });

    it('should never mark a PASS as excepted when an exception names its subject', () => {
      const results = evaluateCompliance(
        sourceInput({
          poDrafts: [draft('po-1', 'sup-01', [line({ lineId: 'l-1' })])],
          approvedExceptions: [
            {
              rule: 'R1',
              subject: {
                poDraftId: 'po-1',
                lineId: 'l-1',
                supplierId: 'sup-01',
                ingredientCode: 'BAWANG-MERAH',
              },
              approvalId: 'approval-g2-01',
            },
          ],
        }),
        params,
      );
      const r1 = results.find((result) => result.rule === 'R1');

      expect(r1?.outcome).toBe('PASS');
      expect(r1?.excepted).toBe(false);
    });
  });

  describe('facts', () => {
    it('should carry the price, the ceiling and the difference when R1 blocks', () => {
      const [result] = evaluateCompliance(
        sourceInput({
          poDrafts: [
            draft('po-1', 'sup-01', [
              line({ lineId: 'l-1', unitPriceRupiah: 35_500n, referencePriceRupiah: 32_000n }),
            ]),
          ],
        }),
        params,
      );

      expect(result?.facts).toStrictEqual({
        excessRupiah: '3500',
        referencePriceKind: 'HAP',
        referencePriceRupiah: '32000',
        unitPriceRupiah: '35500',
      });
    });

    it('should name the largest contributor when R5 blocks on a tie broken by code', () => {
      const results = evaluateCompliance(
        sourceInput({
          serviceDays: [
            day({
              portions: 1_000n,
              groups: [
                {
                  portionGroup: 'kelompokA',
                  portions: 1_000n,
                  ingredientCosts: [
                    { ingredientCode: 'TELUR-AYAM', costRupiah: 5_000_000n },
                    { ingredientCode: 'AYAM-BROILER', costRupiah: 5_000_000n },
                  ],
                },
              ],
            }),
          ],
        }),
        params,
      );
      const r5 = results.find((result) => result.rule === 'R5');

      expect(r5?.outcome).toBe('BLOCK');
      expect(r5?.facts.largestContributorCode).toBe('AYAM-BROILER');
      expect(r5?.facts.excessRupiah).toBe('2000000');
      expect(r5?.facts.excessPerPortionRupiah).toBe('2000');
      expect(r5?.facts.costPerPortionRupiah).toBe('10000');
    });

    it('should round a per-portion figure half away from zero when the division is not exact', () => {
      const results = evaluateCompliance(
        sourceInput({
          serviceDays: [
            day({
              portions: 3n,
              operationalCostRupiah: 9_500n,
              groups: [],
            }),
          ],
        }),
        params,
      );
      const r6 = results.find((result) => result.rule === 'R6');

      // 9.500 / 3 = 3166,67 -> 3167, and the cap is 3.000 x 3 = 9.000.
      expect(r6?.facts.operationalPerPortionRupiah).toBe('3167');
      expect(r6?.outcome).toBe('WARN');
    });

    it('should list the local suppliers that sell the commodity when R3 warns', () => {
      const results = evaluateCompliance(
        sourceInput({
          poDrafts: [draft('po-1', 'sup-99', [line({ lineId: 'l-1' })], false)],
          localSuppliersByIngredientCode: { 'BAWANG-MERAH': ['sup-07', 'sup-03', 'sup-07'] },
        }),
        params,
      );
      const r3 = results.find((result) => result.rule === 'R3');

      expect(r3?.outcome).toBe('WARN');
      expect(r3?.facts.suggestedLocalSupplierIds).toBe('sup-03,sup-07');
      expect(r3?.facts.suggestedLocalSupplierCount).toBe('2');
    });
  });

  describe('aturan yang tidak menghasilkan apa-apa', () => {
    it('should produce no result at all when an empty SOURCE input is evaluated', () => {
      expect(evaluateCompliance(sourceInput(), params)).toStrictEqual([]);
    });

    it('should produce no R6 result when the operational cost has not been recorded', () => {
      const results = evaluateCompliance(
        sourceInput({ serviceDays: [day({ operationalCostRupiah: null })] }),
        params,
      );
      expect(results.filter((result) => result.rule === 'R6')).toStrictEqual([]);
    });

    it('should produce no R5 result when a portion group serves nobody', () => {
      const results = evaluateCompliance(
        sourceInput({
          serviceDays: [
            day({
              groups: [
                {
                  portionGroup: 'kelompokA',
                  portions: 0n,
                  ingredientCosts: [{ ingredientCode: 'BERAS-PREMIUM', costRupiah: 1_000n }],
                },
              ],
            }),
          ],
        }),
        params,
      );
      expect(results.filter((result) => result.rule === 'R5')).toStrictEqual([]);
    });

    it('should produce no R6 result when the day serves nobody', () => {
      const results = evaluateCompliance(
        sourceInput({ serviceDays: [day({ portions: 0n, operationalCostRupiah: 1_000n })] }),
        params,
      );
      expect(results.filter((result) => result.rule === 'R6')).toStrictEqual([]);
    });

    it('should produce no R8 result when SETTLE carries no budget', () => {
      const results = evaluateCompliance(
        { phase: 'SETTLE', invoices: [], approvedExceptions: [] },
        params,
      );
      expect(results).toStrictEqual([]);
    });

    it('should run only the settlement rules when the phase is SETTLE', () => {
      const results = evaluateCompliance(
        {
          phase: 'SETTLE',
          invoices: [
            {
              invoiceId: 'inv-1',
              poDraftId: 'po-1',
              supplierId: 'sup-01',
              amountRupiah: 1_000n,
              receivedValueRupiah: 1_000n,
            },
          ],
          budget: { paguRupiah: 10_000n, realisasiRupiah: 9_000n },
          approvedExceptions: [],
        },
        params,
      );
      expect(results.map((result) => result.rule)).toStrictEqual(['R7', 'R8']);
    });
  });

  describe('computeCarryover', () => {
    it('should carry the remainder forward when the period underspent', () => {
      expect(computeCarryover(300_000_000n, 271_500_000n)).toStrictEqual({
        carryoverRupiah: 28_500_000n,
        overspendRupiah: 0n,
      });
    });

    it('should carry nothing and report the overspend when the period overspent', () => {
      expect(computeCarryover(300_000_000n, 300_000_001n)).toStrictEqual({
        carryoverRupiah: 0n,
        overspendRupiah: 1n,
      });
    });

    it('should carry nothing when the period spent its allocation exactly', () => {
      expect(computeCarryover(300_000_000n, 300_000_000n)).toStrictEqual({
        carryoverRupiah: 0n,
        overspendRupiah: 0n,
      });
    });
  });
});
