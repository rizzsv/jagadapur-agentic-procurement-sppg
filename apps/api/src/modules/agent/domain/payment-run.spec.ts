import { describe, expect, it } from '@jest/globals';

import { readPaymentTargets } from './payment-run.js';

describe('readPaymentTargets', () => {
  it.each([
    ['Bayar tagihan INV-SUP-BUAH-10-0021.', ['INV-SUP-BUAH-10-0021']],
    ['Jadwalkan pembayaran INV-A-1 dan inv-b-2, lalu INV-A-1 lagi', ['INV-A-1', 'INV-B-2']],
  ])('membaca nomor tagihan dari "%s"', (goal, expected) => {
    expect(readPaymentTargets(goal)).toEqual(expected);
  });

  it('mengenali permintaan bayar yang tidak menyebut nomor', () => {
    expect(readPaymentTargets('Bayar semua tagihan pemasok.')).toEqual([]);
  });

  it.each([
    'Siapkan belanja untuk 4 Januari 2027.',
    'Siapkan belanja, pembayaran menyusul.',
    'Periksa INV-SUP-BUAH-10-0021.',
  ])('membiarkan "%s" sebagai run belanja', (goal) => {
    expect(readPaymentTargets(goal)).toBeNull();
  });
});
