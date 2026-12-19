import { describe, expect, it } from '@jest/globals';

import { composeRunSummary, readAllocationFacts, readVerdict } from './run-summary.js';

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
      allocation: readAllocationFacts(ALLOCATION),
      verdict: 'PASS',
    });

    expect(summary).toContain('Belanja empat Januari sudah dialokasikan.');
    expect(summary).toContain('FEASIBLE');
    expect(summary).toContain('16 pemasok');
    expect(summary).toContain('1949 basis poin');
    expect(summary).toContain('Pemeriksaan aturan terakhir: PASS.');
  });

  it('menyebut gerbang persetujuan saat verdict butuh pengecualian', () => {
    const summary = composeRunSummary('Selesai.', {
      allocation: readAllocationFacts(ALLOCATION),
      verdict: 'NEEDS_EXCEPTION',
    });
    expect(summary).toContain('belum bisa dikirim');
    expect(summary).toContain('T-38');
  });

  it('menyebut gerbang persetujuan saat verdict memblokir', () => {
    const summary = composeRunSummary('Selesai.', { allocation: null, verdict: 'BLOCKED' });
    expect(summary).toContain('belum bisa dikirim');
  });

  it('tidak menyebut gerbang saat pemeriksaan lolos', () => {
    const summary = composeRunSummary('Selesai.', { allocation: null, verdict: 'PASS' });
    expect(summary).not.toContain('T-38');
  });

  it('tetap mengembalikan kalimat kalau model tidak menulis apa-apa', () => {
    expect(composeRunSummary(null, { allocation: null, verdict: null })).toBe(
      'Run selesai tanpa ringkasan dari model.',
    );
    expect(composeRunSummary('   ', { allocation: null, verdict: null })).toContain(
      'tanpa ringkasan',
    );
  });
});
