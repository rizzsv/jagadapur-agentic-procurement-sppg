import { describe, expect, it } from 'vitest';

import { RecordInvoiceRequestSchema } from './api.js';
import { findInvoiceNumbers } from './number.js';

const accepts = (number: string): boolean =>
  RecordInvoiceRequestSchema.shape.number.safeParse(number).success;

describe('invoice numbers', () => {
  it.each(['INV-SUP-TANI-01-0031', 'INV/2027/01/0007', 'INV_2027-7'])(
    'reads %s whole out of a goal, as it was recorded',
    (number) => {
      expect(accepts(number)).toBe(true);
      expect(findInvoiceNumbers(`Bayar tagihan ${number}, lalu selesai.`)).toEqual([number]);
      expect(findInvoiceNumbers(`Bayar no.${number.toLowerCase()}.`)).toEqual([number]);
    },
  );

  it.each(['INV-7/A--1', 'INV-7.5', 'KW-INV-7', 'XINV-7', 'INV-7-/A'])(
    'reads nothing from %s rather than a part that names another bill',
    (text) => {
      expect(findInvoiceNumbers(`Bayar tagihan ${text} sekarang`)).toEqual([]);
    },
  );

  it('lists each number once', () => {
    expect(findInvoiceNumbers('INV-1, inv-1 dan INV-2')).toEqual(['INV-1', 'INV-2']);
  });

  it.each(['INV-7.5', 'INV--7', 'INV-7-', '/INV-7', 'INV 7', '', 'A'.repeat(65)])(
    'refuses to record %j',
    (number) => {
      expect(accepts(number)).toBe(false);
    },
  );
});
