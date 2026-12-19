/**
 * R9 — the seven commodities that must go through the portal (PRD.md §7).
 *
 * Rice, oil, chicken, egg, beef, fish and milk — from `RuleConfig`, not from
 * this file — may only be bought through the mandated portal. A line that
 * buys one of them any other way is a `BLOCK` with no exception: the channel is
 * a requirement on the purchase, and buying it elsewhere cannot be made
 * compliant after the fact. The agent re-sources the line.
 *
 * A line that does go through the portal passes *with the channel in its
 * facts*, so the approval card can show the channel was checked rather than
 * leaving the reader to assume it.
 *
 * Matched through `matching.ts`, for the same reason R4 is: `beras` has to
 * match `BERAS-PREMIUM` and "Beras Premium Cap Jempol". The commodity's own
 * `isPortalMandatory` column is not consulted here — the list that decides is
 * the one in `RuleConfig`, which is the list a change can be made to without a
 * deploy.
 *
 * Pure function.
 */

import type { RuleResult } from '@dapurjaga/shared';

import type { RuleParams } from '../rule-params.js';

import { findMatchingLabel } from './matching.js';
import { ruleResult } from './result-builder.js';
import type { CompliancePurchaseOrder } from './types.js';

const MANDATED_CHANNEL = 'PORTAL_WAJIB';

export function evaluateR9(
  poDrafts: readonly CompliancePurchaseOrder[],
  params: RuleParams,
): RuleResult[] {
  const results: RuleResult[] = [];

  for (const draft of poDrafts) {
    for (const line of draft.lines) {
      const matched = findMatchingLabel(params.mandatoryPortalItems, [
        line.ingredientCode,
        line.listingName,
      ]);
      if (matched === null) {
        continue;
      }

      const subject = {
        poDraftId: draft.poDraftId,
        lineId: line.lineId,
        supplierId: draft.supplierId,
        ingredientCode: line.ingredientCode,
        ...(line.serviceDate === null ? {} : { serviceDate: line.serviceDate }),
      };
      const facts = { mandatoryLabel: matched, channel: line.channel };

      results.push(
        line.channel === MANDATED_CHANNEL
          ? ruleResult({ rule: 'R9', outcome: 'PASS', code: 'PORTAL_CHANNEL_USED', subject, facts })
          : ruleResult({
              rule: 'R9',
              outcome: 'BLOCK',
              code: 'PORTAL_CHANNEL_REQUIRED',
              subject,
              facts: {
                ...facts,
                requiredChannel: MANDATED_CHANNEL,
                reason: 'Bahan wajib portal; ganti kanal pembelian, bukan minta pengecualian',
              },
            }),
      );
    }
  }

  return results;
}
