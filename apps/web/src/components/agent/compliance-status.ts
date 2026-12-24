export type ComplianceLevel = 'pass' | 'warn' | 'fail';

export const COMPLIANCE_META: Readonly<
  Record<ComplianceLevel, { readonly tone: string; readonly label: string }>
> = {
  fail: { tone: 'border-fail/35 bg-fail-surface/70', label: 'Aturan R1–R10: Diblokir' },
  warn: {
    tone: 'border-warn/35 bg-warn-surface/70',
    label: 'Aturan R1–R10: Perlu Pengecualian',
  },
  pass: { tone: 'border-pass/35 bg-pass-surface/70', label: 'Aturan R1–R10: Lolos' },
};

const FAIL_PATTERN = /blocked|diblokir|gagal|melanggar|ditolak|fail|\br4\b/i;
const WARN_PATTERN = /needs_exception|pengecualian|peringatan|warning|pass_with_warnings|melebihi/i;

export function classifyComplianceSummary(ok: boolean, summary: string): ComplianceLevel {
  if (!ok || FAIL_PATTERN.test(summary)) return 'fail';
  if (WARN_PATTERN.test(summary)) return 'warn';
  return 'pass';
}
