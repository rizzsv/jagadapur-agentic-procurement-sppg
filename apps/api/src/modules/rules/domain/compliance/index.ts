/**
 * The compliance engine's public surface (T-29).
 *
 * The loader and the `check_compliance` tool import from here; the rule files
 * themselves are an implementation detail of `evaluateCompliance`. `types.ts`
 * is exported because the loader has to build the input, and `computeCarryover`
 * because the period report (US-5) needs the number without a `RuleResult`.
 */

export { evaluateCompliance } from './evaluate.js';
export { summarizeCompliance } from './verdict.js';
export { computeCarryover, type CarryoverResult } from './r8-carryover.js';
export { RULE_EXCEPTION_ALLOWED } from './result-builder.js';
export type * from './types.js';
