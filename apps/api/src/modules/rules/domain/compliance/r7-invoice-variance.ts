/**
 * R7 — the invoice against what actually arrived (PRD.md §7).
 *
 * "Biaya riil dari nota, tanpa untung": payment waits until a difference is
 * explained. The comparison is one-sided on purpose. An invoice *below* the
 * value received is no one's problem to hold up — the kitchen is not being
 * overcharged — so it passes. An invoice above it fails:
 *
 *  - above the value received but within `invoiceTolerance` → `WARN`, never a
 *    silent pass. A difference is a difference; the tolerance decides whether
 *    it holds up a payment, not whether it is reported.
 *  - above the tolerance → `HOLD`, which a human may release at G2 with a
 *    written reason (PRD.md §7, US-4).
 *
 * The tolerance is compared exactly, against the received value: a difference
 * of exactly 2% warns and 2.01% holds, with no rounding at the boundary.
 *
 * Pure function.
 */

import { serializeRupiah, shareInBasisPoints, type RuleResult } from '@dapurjaga/shared';

import { shareToBasisPoints } from '../rule-checks.js';
import type { RuleParams } from '../rule-params.js';

import { ruleResult } from './result-builder.js';
import type { ComplianceInvoice } from './types.js';

export function evaluateR7(
  invoices: readonly ComplianceInvoice[],
  params: RuleParams,
): RuleResult[] {
  const toleranceBasisPoints = shareToBasisPoints(params.invoiceTolerance);

  return invoices.map((invoice) => {
    const differenceRupiah = invoice.amountRupiah - invoice.receivedValueRupiah;
    const subject = {
      invoiceId: invoice.invoiceId,
      poDraftId: invoice.poDraftId,
      supplierId: invoice.supplierId,
    };
    const facts: Record<string, string> = {
      invoiceAmountRupiah: serializeRupiah(invoice.amountRupiah),
      receivedValueRupiah: serializeRupiah(invoice.receivedValueRupiah),
      differenceRupiah: serializeRupiah(differenceRupiah),
      differenceBasisPoints: String(
        shareInBasisPoints(
          differenceRupiah < 0n ? -differenceRupiah : differenceRupiah,
          invoice.receivedValueRupiah,
        ),
      ),
      toleranceBasisPoints: String(toleranceBasisPoints),
    };

    if (differenceRupiah <= 0n) {
      return ruleResult({
        rule: 'R7',
        outcome: 'PASS',
        code: 'INVOICE_AT_OR_BELOW_RECEIPT',
        subject,
        facts,
      });
    }

    const aboveTolerance =
      differenceRupiah * 10_000n > invoice.receivedValueRupiah * toleranceBasisPoints;

    return aboveTolerance
      ? ruleResult({
          rule: 'R7',
          outcome: 'HOLD',
          code: 'INVOICE_ABOVE_RECEIPT',
          subject,
          facts,
        })
      : ruleResult({
          rule: 'R7',
          outcome: 'WARN',
          code: 'INVOICE_ABOVE_RECEIPT_WITHIN_TOLERANCE',
          subject,
          facts,
        });
  });
}
