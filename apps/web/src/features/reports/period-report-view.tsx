import {
  formatRupiah,
  formatWib,
  type ApprovalSummaryView,
  type AuditVerification,
  type PeriodDashboard,
} from '@dapurjaga/shared';
import { Lock, ShieldCheck } from 'lucide-react';
import Link from 'next/link';

import { formatGateTitle } from '@/components/agent/tool-labels';
import { Badge } from '@/components/ui/badge';
import { formatApprovalStatusLabel } from '@/lib/labels';

interface PeriodReportViewProps {
  readonly dashboard: PeriodDashboard;
  readonly approvedGates: readonly ApprovalSummaryView[];
  readonly verification: AuditVerification | null;
  readonly sppgName?: string;
}

export function PeriodReportView({
  dashboard,
  approvedGates,
  verification,
  sppgName = 'Dapur SPPG',
}: PeriodReportViewProps) {
  return (
    <div className="space-y-8">
      <div className="grid divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <div className="p-5">
          <p className="text-xs font-medium text-muted-foreground">Total Anggaran Bahan</p>
          <p className="tabular mt-1.5 text-xl font-semibold tracking-[-0.02em] text-foreground">
            {formatRupiah(dashboard.budget.budgetTotalRupiah)}
          </p>
          <p className="mt-1 text-xs text-subtle">Periode 10 hari · {sppgName}</p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-muted-foreground">Sudah Disetujui</p>
          <p className="tabular mt-1.5 text-xl font-semibold tracking-[-0.02em] text-foreground">
            {formatRupiah(dashboard.budget.committedRupiah)}
          </p>
          <p className="mt-1 text-xs text-subtle">Berdasarkan pesanan terotorisasi</p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-muted-foreground">Sisa Dana Periode Berikut</p>
          <p className="tabular mt-1.5 text-xl font-semibold tracking-[-0.02em] text-primary">
            {formatRupiah(dashboard.budget.remainingRupiah)}
          </p>
          <p className="mt-1 text-xs text-subtle">Per {formatWib(dashboard.asOf)}</p>
        </div>
      </div>

      {verification ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-grouped/60 px-5 py-3.5 text-xs">
          <span className="inline-flex items-center gap-2 font-medium text-foreground">
            <ShieldCheck className="h-4 w-4 text-pass" aria-hidden="true" />
            Catatan aktivitas terverifikasi ({String(verification.eventCount)} catatan)
          </span>
          <Badge
            variant={verification.valid ? 'pass' : 'fail'}
            className="border-none px-2.5 py-0.5 text-xs"
          >
            {verification.valid ? 'Utuh' : 'Perlu pemeriksaan'}
          </Badge>
        </div>
      ) : null}

      <section aria-labelledby="report-approvals-heading" className="space-y-3">
        <div>
          <h2
            id="report-approvals-heading"
            className="text-[15px] font-semibold tracking-[-0.015em] text-foreground"
          >
            Persetujuan pada Periode Ini
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Daftar keputusan yang telah disetujui untuk periode berjalan.
          </p>
        </div>

        {approvedGates.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border px-5 py-8 text-center text-sm text-muted-foreground">
            Belum ada persetujuan berstatus {formatApprovalStatusLabel('APPROVED').toLowerCase()}{' '}
            pada periode ini.
          </div>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
            {approvedGates.map((gate) => (
              <li
                key={gate.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-sm"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="pass" className="border-none px-2 py-0.5 text-xs">
                    {formatGateTitle(gate.gate)}
                  </Badge>
                  <span className="font-mono text-[11px] text-subtle">{gate.gate}</span>
                  <span className="font-medium text-foreground">{gate.summary}</span>
                </div>
                <span className="tabular text-xs text-muted-foreground">
                  {gate.decidedAt ? formatWib(gate.decidedAt) : '—'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-grouped/60 px-5 py-4 text-xs text-muted-foreground print:hidden">
        <span className="inline-flex items-center gap-2">
          <Lock className="h-4 w-4 text-primary" aria-hidden="true" />
          Penguncian permanen laporan periode dilakukan oleh Kepala SPPG.
        </span>
        <Link href="/approvals" className="font-semibold text-primary hover:underline">
          Buka Persetujuan →
        </Link>
      </div>
    </div>
  );
}
