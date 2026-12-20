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
// Exported for the supplier solver (T-31), which screens out the offers R4 and
// R9 would refuse *before* planning them. It has to decide "is this Minyakita"
// exactly the way R4 decides it, and a second matcher would be a second
// opinion: the day they disagree the solver plans a line the engine rejects.
export { findMatchingLabel, labelMatchesAny, normalizeLabel } from './matching.js';
export { RULE_EXCEPTION_ALLOWED } from './result-builder.js';
export type * from './types.js';
