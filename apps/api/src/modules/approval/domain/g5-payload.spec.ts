import { describe, expect, it } from '@jest/globals';
import { G5ApprovalPayloadSchema, type PeriodReport } from '@dapurjaga/shared';

import { ApprovalError } from './errors.js';
import { buildG5Payload } from './g5-payload.js';

const REPORT: PeriodReport = {
  periodId: 'period-3',
  periodSequence: 3,
  startDate: '2026-12-14',
  endDate: '2026-12-25',
  ruleConfigVersion: 1,
  budgetRupiah: '276000000',
  carryInRupiah: '0',
  paguRupiah: '276000000',
  committedRupiah: '4700000',
  invoicedRupiah: '4700000',
  claimedRupiah: '320000',
  realisasiRupiah: '4380000',
  carryOutRupiah: '271620000',
  overspendRupiah: '0',
  exceptions: [],
  openItems: [],
  runs: [],
  reportHash: 'a'.repeat(64),
};
const OPEN: PeriodReport = {
  ...REPORT,
  openItems: [
    { code: 'INVOICE_NOT_MATCHED', reference: 'INV-1', detail: 'tagihan belum dicocokkan' },
  ],
};
const AFTER = new Date('2027-01-04T01:00:00.000Z');

const refusal = (work: () => unknown): string => {
  try {
    work();
  } catch (error) {
    return error instanceof ApprovalError ? `${error.code}: ${error.message}` : String(error);
  }
  return 'tidak menolak';
};

describe('buildG5Payload', () => {
  it('memuat laporan utuh dan ringkasannya', () => {
    const { payload, summary } = buildG5Payload({ report: REPORT, asOf: AFTER });

    expect(G5ApprovalPayloadSchema.parse(payload)).toEqual(payload);
    expect(payload.report).toEqual(REPORT);
    expect(summary).toBe(
      'G5 · Kunci laporan periode 3: realisasi Rp4.380.000, sisa dana Rp271.620.000, 0 pengecualian',
    );
    expect(payload.summary).toBe(summary);
  });

  it('menyebut belanja melebihi pagu di ringkasan', () => {
    const { summary } = buildG5Payload({
      report: { ...REPORT, carryOutRupiah: '0', overspendRupiah: '1000' },
      asOf: AFTER,
    });

    expect(summary).toContain('melebihi pagu Rp1.000');
  });

  it('menolak dengan daftar pekerjaan yang masih terbuka', () => {
    expect(refusal(() => buildG5Payload({ report: OPEN, asOf: AFTER }))).toMatch(
      /^PERIOD_NOT_CLOSABLE: .*INV-1: tagihan belum dicocokkan/u,
    );
  });

  it('menolak periode yang belum berakhir', () => {
    const lastDay = new Date('2026-12-25T10:00:00.000Z');

    expect(refusal(() => buildG5Payload({ report: REPORT, asOf: lastDay }))).toMatch(
      /^PERIOD_NOT_CLOSABLE: .*2026-12-25/u,
    );
  });

  it('tidak menilai lagi saat dibangun ulang, supaya perubahan terbaca dari hash', () => {
    expect(buildG5Payload({ report: OPEN, asOf: null }).payload.report).toEqual(OPEN);
  });
});
