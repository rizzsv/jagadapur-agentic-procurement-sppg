import { describe, expect, it } from '@jest/globals';
import type { InvoiceMatchResult } from '@dapurjaga/shared';

import { buildG4Payload, type G4Invoice } from './g4-payload.js';

/** What G4 pays once a bill has been matched (T-50 decision 5). */

const MATCHED: InvoiceMatchResult = {
  version: 1,
  verdict: 'MATCHED',
  lines: [],
  invoiceAmountRupiah: '4000000',
  supportedValueRupiah: '3680000',
  differenceRupiah: '320000',
  toleranceBasisPoints: '200',
  ruleConfigVersion: 1,
  claimId: 'klaim-1',
  creditRupiah: '320000',
  payableRupiah: '3680000',
  reasons: [],
};

const build = (matchResult: unknown) =>
  buildG4Payload({
    periodId: 'periode-1',
    runId: 'run-1',
    scheduledFor: '2027-01-04',
    targets: ['INV-1'],
    invoices: [
      {
        id: 'inv-1',
        number: 'INV-1',
        status: 'MATCHED',
        amountRupiah: 4_000_000n,
        matchResult,
        poNumber: 'PO-1',
        supplierCode: 'SUP-1',
        supplierName: 'Pemasok',
        account: { currentHash: 'hash', updatedAt: null, lastPaidHash: null, last4: '1234' },
        payment: null,
      } satisfies G4Invoice,
    ],
  });

describe('nominal G4', () => {
  it('membayar sisa sesudah potongan klaim', () => {
    const { payload, summary } = build(MATCHED);

    expect(payload.totalRupiah).toBe('3680000');
    expect(payload.invoices[0]?.amountRupiah).toBe('3680000');
    expect(summary).toContain('Rp3.680.000');
  });

  it('membayar penuh tagihan yang cocok tanpa hasil pencocokan', () => {
    expect(build(null).payload.totalRupiah).toBe('4000000');
  });

  it('menolak menebak kalau hasil pencocokan tidak terbaca', () => {
    expect(() => build({ payableRupiah: '-1' })).toThrow();
  });
});
