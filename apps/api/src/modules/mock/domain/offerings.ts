/**
 * Which supplier carries which commodity (DATA.md §4).
 *
 * Derived from the codes rather than stored, so the mocks follow whatever the
 * seed puts in `Supplier` and `Ingredient` instead of needing a table of their
 * own. Each supplier carries roughly 40% of the catalogue.
 *
 * One commodity is pinned to one supplier on purpose. Without that anchor a
 * commodity can, by chance, be carried by nobody — unlikely with twenty
 * suppliers, certain with two in a test — and "no supplier sells rice" is a
 * confusing way for a demo to fail.
 *
 * Pure module (ARCHITECTURE.md §3).
 */

import { indexOf, rollBasisPoints } from './deterministic.js';

/** Share of the catalogue one supplier carries, in basis points. */
export const OFFERING_SHARE_BASIS_POINTS = 4_000;

/**
 * The supplier guaranteed to carry this commodity, or null when there are no
 * suppliers at all. Picked from the codes, so it does not move between runs.
 */
export function anchorSupplierCode(
  ingredientCode: string,
  supplierCodes: readonly string[],
): string | null {
  if (supplierCodes.length === 0) {
    return null;
  }
  const sorted = [...supplierCodes].sort((left, right) => left.localeCompare(right));
  return sorted[indexOf([ingredientCode, 'anchor'], sorted.length)] ?? null;
}

export interface OfferingQuestion {
  supplierCode: string;
  ingredientCode: string;
  /** The result of `anchorSupplierCode` for this commodity. */
  anchorSupplierCode: string | null;
}

/** Whether this supplier carries this commodity. */
export function sellsIngredient(question: OfferingQuestion): boolean {
  if (question.supplierCode === question.anchorSupplierCode) {
    return true;
  }
  return (
    rollBasisPoints([question.supplierCode, question.ingredientCode, 'offering']) <
    OFFERING_SHARE_BASIS_POINTS
  );
}
