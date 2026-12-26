import { describe, expect, it } from '@jest/globals';

import {
  composeRunSummary,
  EMPTY_RUN_FACTS,
  readAllocationFacts,
  readQueuedOrders,
  readVerdict,
} from './run-summary.js';

/**
 * The closing facts (T-32, decision 7).
 *
 * The prose is the model's; the status and the verdict are not. These tests
 * exist because the expensive failure is a confident summary: a model that
 * writes "belanja siap" over an INFEASIBLE allocation would be telling a
 * Pengawas Keuangan to expect purchase orders that cannot be sent.
 */

const ALLOCATION = {
  status: 'FEASIBLE',
  metrics: { supplierCount: 16, maxShareBasisPoints: '1949' },
  needsExceptionCount: 2,
  poDraftCount: 16,
};

describe('membaca fakta dari hasil tool', () => {
  it('mengambil status dan metrik alokasi', () => {
    expect(readAllocationFacts(ALLOCATION)).toEqual({
      status: 'FEASIBLE',
      supplierCount: 16,
      maxShareBasisPoints: '1949',
      needsExceptionCount: 2,
      poDraftCount: 16,
    });
  });

  it('mengembalikan null kalau hasilnya bukan ringkasan alokasi', () => {
    expect(readAllocationFacts(null)).toBeNull();
    expect(readAllocationFacts('selesai')).toBeNull();
    expect(readAllocationFacts({ metrics: {} })).toBeNull();
  });

  it('tidak mengarang angka saat metriknya tidak lengkap', () => {
    const facts = readAllocationFacts({ status: 'INFEASIBLE' });
    expect(facts).toEqual({
      status: 'INFEASIBLE',
      supplierCount: 0,
      maxShareBasisPoints: '0',
      needsExceptionCount: 0,
      poDraftCount: 0,
    });
  });

  it('mengambil verdict pemeriksaan aturan', () => {
    expect(readVerdict({ verdict: 'BLOCKED' })).toBe('BLOCKED');
    expect(readVerdict({ hasil: 'lolos' })).toBeNull();
  });
});

describe('ringkasan penutup', () => {
  it('menggabungkan kalimat model dengan angka dari tool', () => {
    const summary = composeRunSummary('Belanja empat Januari sudah dialokasikan.', {
      ...EMPTY_RUN_FACTS,
      allocation: readAllocationFacts(ALLOCATION),
      verdict: 'PASS',
    });

    expect(summary).toContain('Belanja empat Januari sudah dialokasikan.');
    expect(summary).toContain('FEASIBLE');
    expect(summary).toContain('16 pemasok');
    expect(summary).toContain('1949 basis poin');
    expect(summary).toContain('Pemeriksaan aturan terakhir: PASS.');
  });

  it('menyebut belanja belum bisa dikirim saat verdict butuh pengecualian', () => {
    const summary = composeRunSummary('Selesai.', {
      ...EMPTY_RUN_FACTS,
      allocation: readAllocationFacts(ALLOCATION),
      verdict: 'NEEDS_EXCEPTION',
    });
    expect(summary).toContain('belum bisa dikirim');
  });

  it('menyebut belanja belum bisa dikirim saat verdict memblokir', () => {
    const summary = composeRunSummary('Selesai.', { ...EMPTY_RUN_FACTS, verdict: 'BLOCKED' });
    expect(summary).toContain('belum bisa dikirim');
  });

  it('tidak menyebut halangan saat pemeriksaan lolos', () => {
    const summary = composeRunSummary('Selesai.', { ...EMPTY_RUN_FACTS, verdict: 'PASS' });
    expect(summary).not.toContain('belum bisa dikirim');
  });

  it('tetap mengembalikan kalimat kalau model tidak menulis apa-apa', () => {
    expect(composeRunSummary(null, EMPTY_RUN_FACTS)).toBe(
      'Run selesai tanpa ringkasan dari model.',
    );
    expect(composeRunSummary('   ', EMPTY_RUN_FACTS)).toContain('tanpa ringkasan');
  });

  describe('sesudah PO diantrekan', () => {
    const facts = {
      ...EMPTY_RUN_FACTS,
      queued: readQueuedOrders({
        queuedCount: 15,
        totalRupiah: '25776112',
        orders: [{ poId: 'po-1', number: 'PO-1', supplierCode: 'SUP-1', totalRupiah: '25776112' }],
      }),
    };

    it('menyebut jumlah dan total yang diantrekan', () => {
      const summary = composeRunSummary('Semua PO sudah diantrekan, belum terkirim.', facts);
      expect(summary).toContain('Semua PO sudah diantrekan, belum terkirim.');
      expect(summary).toMatch(/15 PO masuk antrean kirim.*25\.776\.112/u);
    });

    it.each(['Semua PO sudah terkirim ke pemasok.', '15 PO berhasil dikirim.'])(
      'membuang kalimat model yang mengaku sudah mengirim: %s',
      (claim) => {
        // No supplier has confirmed anything when the run closes (T-39).
        const summary = composeRunSummary(claim, facts);
        expect(summary).not.toContain(claim);
        expect(summary).toContain('15 PO masuk antrean kirim');
      },
    );
  });
});
