/**
 * The approval gate's shared contract (T-38, ADR-003).
 *
 * Mirrors `audit/index.ts`: one barrel per domain area, re-exported from the
 * package root, so `apps/web` and `apps/api` import the same names.
 */

export * from './errors.js';
export * from './gate.js';
export * from './payload.js';
export * from './view.js';
