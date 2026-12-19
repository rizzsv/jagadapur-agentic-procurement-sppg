/**
 * R1 — unit price against the public ceiling (PRD.md §7).
 *
 * HET for rice, HAP for everything else. Above it the line is blocked, and a
 * human may let it through at G2 with a reason; at the ceiling exactly it
 * passes, because the ceiling is the highest allowed price, not the first
 * forbidden one.
 *
 * No ceiling on file is a `WARN`, never a silent `PASS`. R1 cannot be judged
 * without a figure to judge against, and a missing ceiling read as "no limit"
 * is how an unpriced commodity would become the cheapest way past the rule
 * (DATA.md §3).
 *
 * Pure function: the ceiling was resolved by the loader for the line's own
 * service date, so last week's order is still judged against last week's
 * ceiling.
 */

import { serializeRupiah, type RuleResult } from '@dapurjaga/shared';

import { ruleResult } from './result-builder.js';
import type { CompliancePurchaseOrder, CompliancePurchaseOrderLine } from './types.js';

/** `PRICE_ABOVE_HET` or `PRICE_ABOVE_HAP`, so the code names the ceiling. */
function breachCode(line: CompliancePurchaseOrderLine): string {
  return line.referencePriceKind === 'HET' ? 'PRICE_ABOVE_HET' : 'PRICE_ABOVE_HAP';
}

export function evaluateR1(poDrafts: readonly CompliancePurchaseOrder[]): RuleResult[] {
  const results: RuleResult[] = [];

  for (const draft of poDrafts) {
    for (const line of draft.lines) {
      const subject = {
        poDraftId: draft.poDraftId,
        lineId: line.lineId,
        supplierId: draft.supplierId,
        ingredientCode: line.ingredientCode,
        ...(line.serviceDate === null ? {} : { serviceDate: line.serviceDate }),
      };

      if (line.referencePriceRupiah === null) {
        results.push(
          ruleResult({
            rule: 'R1',
            outcome: 'WARN',
            code: 'NO_REFERENCE_PRICE',
            subject,
            facts: {
              unitPriceRupiah: serializeRupiah(line.unitPriceRupiah),
              reason: 'Tidak ada HET/HAP terdaftar untuk bahan ini pada tanggal layanan',
            },
          }),
        );
        continue;
      }

      const excessRupiah = line.unitPriceRupiah - line.referencePriceRupiah;
      const facts: Record<string, string> = {
        unitPriceRupiah: serializeRupiah(line.unitPriceRupiah),
        referencePriceRupiah: serializeRupiah(line.referencePriceRupiah),
        referencePriceKind: line.referencePriceKind ?? 'HAP',
      };

      if (excessRupiah > 0n) {
        results.push(
          ruleResult({
            rule: 'R1',
            outcome: 'BLOCK',
            code: breachCode(line),
            subject,
            facts: { ...facts, excessRupiah: serializeRupiah(excessRupiah) },
          }),
        );
        continue;
      }

      results.push(
        ruleResult({ rule: 'R1', outcome: 'PASS', code: 'PRICE_WITHIN_REFERENCE', subject, facts }),
      );
    }
  }

  return results;
}
