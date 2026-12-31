/**
 * How much of a set of matched bills needed nobody to look (T-50).
 *
 * The PRD's "≥90% baris cocok otomatis" is counted per line, and a line a credit
 * note settled later is not one of them: somebody had to claim it.
 *
 * Pure module.
 */

import type { InvoiceMatchResult } from '@dapurjaga/shared';

export interface LineScore {
  lineCount: number;
  okLineCount: number;
  /** Rounded down, so 89,99% never reads as 90%. */
  autoMatchedBasisPoints: number;
}

export function scoreLines(results: readonly Pick<InvoiceMatchResult, 'lines'>[]): LineScore {
  const lines = results.flatMap((result) => result.lines);
  const okLineCount = lines.filter(({ status }) => status === 'OK').length;
  return {
    lineCount: lines.length,
    okLineCount,
    autoMatchedBasisPoints:
      lines.length === 0 ? 0 : Math.floor((okLineCount * 10_000) / lines.length),
  };
}
