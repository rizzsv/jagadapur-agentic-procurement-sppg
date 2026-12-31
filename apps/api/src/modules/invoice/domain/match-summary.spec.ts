import { describe, expect, it } from '@jest/globals';
import type { InvoiceLineStatus, InvoiceMatchLine } from '@dapurjaga/shared';

import { scoreLines } from './match-summary.js';

const result = (...statuses: InvoiceLineStatus[]) => ({
  lines: statuses.map((status) => ({ status }) as InvoiceMatchLine),
});

describe('persen baris cocok otomatis', () => {
  it('dihitung per baris dari semua tagihan', () => {
    expect(scoreLines([result('OK', 'OK'), result('OK', 'NOT_ORDERED')])).toEqual({
      lineCount: 4,
      okLineCount: 3,
      autoMatchedBasisPoints: 7_500,
    });
  });

  it('dibulatkan ke bawah, dan nol kalau tidak ada baris', () => {
    expect(scoreLines([result('OK', 'OK', 'QTY_ABOVE_RECEIVED')]).autoMatchedBasisPoints).toBe(
      6_666,
    );
    expect(scoreLines([]).autoMatchedBasisPoints).toBe(0);
  });
});
