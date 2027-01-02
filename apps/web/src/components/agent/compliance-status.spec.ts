import { describe, expect, it } from 'vitest';

import { classifyComplianceSummary } from './compliance-status';

describe('classifyComplianceSummary', () => {
  it('classifies PASS summaries as pass when ok is true', () => {
    expect(classifyComplianceSummary(true, 'PASS: Seluruh aturan R1–R10 terpenuhi.')).toBe('pass');
    expect(classifyComplianceSummary(true, 'Lolos semua pemeriksaan kepatuhan.')).toBe('pass');
  });

  it('classifies NEEDS_EXCEPTION and warning summaries as warn', () => {
    expect(classifyComplianceSummary(true, 'NEEDS_EXCEPTION: R1 harga cabai di atas HAP.')).toBe(
      'warn',
    );
    expect(classifyComplianceSummary(true, 'PASS_WITH_WARNINGS: R3 porsi pemasok lokal 52%.')).toBe(
      'warn',
    );
    expect(classifyComplianceSummary(true, 'Peringatan: perlu pengecualian tertulis G2.')).toBe(
      'warn',
    );
  });

  it('classifies R5 budget excess summaries as warn', () => {
    expect(
      classifyComplianceSummary(true, 'R5: biaya bahan per porsi melebihi pagu kelompok A.'),
    ).toBe('warn');
    expect(classifyComplianceSummary(true, 'NEEDS_EXCEPTION pada R5 — melebihi batas bahan.')).toBe(
      'warn',
    );
  });

  it('classifies BLOCKED and R4 summaries as fail', () => {
    expect(classifyComplianceSummary(true, 'BLOCKED: R4 menemukan Minyakita bersubsidi.')).toBe(
      'fail',
    );
    expect(classifyComplianceSummary(true, 'Diblokir karena item subsidi terdeteksi.')).toBe(
      'fail',
    );
    expect(classifyComplianceSummary(true, 'R4 barang bersubsidi tidak diizinkan.')).toBe('fail');
    expect(classifyComplianceSummary(true, 'Melanggar aturan keras pada daftar bahan.')).toBe(
      'fail',
    );
  });

  it('always classifies ok=false as fail regardless of summary text', () => {
    expect(classifyComplianceSummary(false, 'PASS: semua aturan lolos.')).toBe('fail');
    expect(classifyComplianceSummary(false, 'NEEDS_EXCEPTION: butuh G2.')).toBe('fail');
  });

  it('does not falsely match r4 inside unrelated alphanumeric tokens', () => {
    expect(classifyComplianceSummary(true, 'Order PR4001 lulus semua cek.')).toBe('pass');
  });
});
