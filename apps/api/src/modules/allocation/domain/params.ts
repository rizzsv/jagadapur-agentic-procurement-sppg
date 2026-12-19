/**
 * `RuleConfig` as the solver reads it (T-31 decision 1).
 *
 * The one place a stored decimal share becomes basis points for the solver, the
 * same way `rule-checks.ts` is the one place it becomes basis points for R2 and
 * R7 — and through the very same function, so the cap the solver plans against
 * and the cap R2 judges against are one number, not two that happen to agree.
 *
 * Pure module.
 */

import { shareToBasisPoints } from '../../rules/domain/rule-checks.js';
import type { RuleParams } from '../../rules/domain/rule-params.js';

import type { AllocationParams } from './types.js';

export function toAllocationParams(params: RuleParams): AllocationParams {
  return {
    minSuppliers: params.minSuppliers,
    maxSupplierShareBasisPoints: shareToBasisPoints(params.maxSupplierShare),
    localTargetBasisPoints: shareToBasisPoints(params.localSupplierTarget),
    forbiddenItems: params.forbiddenItems,
    mandatoryPortalItems: params.mandatoryPortalItems,
  };
}
