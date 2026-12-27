/**
 * The solver's public surface (T-31).
 *
 * The loader and the `allocate_suppliers` tool import from here; the greedy
 * fill, the candidate order and the three repairs are implementation details of
 * `allocate`. `types.ts` is exported because the loader has to build the input,
 * and `toAllocationParams` because only `RuleConfig` may decide the limits.
 */

export { allocate } from './allocate.js';
export { toAllocationParams } from './params.js';
export { screenOffers } from './screening.js';
export type * from './types.js';
