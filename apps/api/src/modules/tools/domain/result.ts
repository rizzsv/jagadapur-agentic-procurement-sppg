/**
 * Shaping what a read tool hands back to the model (AI_AGENT.md §4).
 *
 * Results are a summary plus ids, never a table dump: context costs tokens and
 * a long table invites the model to do arithmetic on it. Anything longer than
 * the row limit is cut and says so, so the model knows to narrow its question
 * rather than assume it has seen everything.
 *
 * Pure module (ARCHITECTURE.md §3).
 */

import { TOOL_ROW_LIMIT } from '@dapurjaga/shared';

export interface LimitedRows<T> {
  rows: T[];
  /**
   * How many rows the caller is looking at, which is `rows.length`.
   *
   * Deliberately not "how many matched in total": a query that fetches one row
   * past the limit to detect the cut cannot report a true total, and a number
   * that means "total" in one tool and "fetched" in another is worse than no
   * number at all. `truncated` is what tells the model to narrow its question.
   */
  returned: number;
  truncated: boolean;
}

/** Cuts a result set to the row limit and reports whether it was cut. */
export function limitRows<T>(rows: readonly T[], limit: number = TOOL_ROW_LIMIT): LimitedRows<T> {
  const kept = rows.slice(0, limit);
  return {
    rows: kept,
    returned: kept.length,
    truncated: rows.length > limit,
  };
}

/**
 * Wraps text written by a supplier so the model reads it as data
 * (AI_AGENT.md §7). `<` and `>` are escaped first: without that, a note
 * containing `</supplier_note>` would close the tag and continue as if it were
 * the system's own words, which is exactly the injection the tag exists to
 * prevent.
 */
export function wrapSupplierNote(note: string | null): string | null {
  if (note === null || note.trim() === '') {
    return null;
  }
  const escaped = note.replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return `<supplier_note>${escaped}</supplier_note>`;
}

/** A calendar date as `YYYY-MM-DD`, the form every tool argument uses. */
export function toServiceDate(value: Date): string {
  return value.toISOString().slice(0, 10);
}
