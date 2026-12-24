import {
  formatRupiah,
  formatWib,
  type ApprovalSummaryView,
  type AuditVerification,
  type PeriodDashboard,
} from '@dapurjaga/shared';
import { FileBarChart2, Lock, ShieldCheck } from 'lucide-react';
import Link from 'next/link';

import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
    <>
      <div className="grid gap-4 sm:grid-cols-3">
        <Card className="bg-surface">
          <CardHeader className="pb-2">
            <CardDescription>Total Pagu Bahan</CardDescription>
            <CardTitle className="tabular text-xl">
              {formatRupiah(dashboard.budget.budgetTotalRupiah)}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Periode 10 hari · {sppgName}
          </CardContent>
        </Card>

        <Card className="bg-surface">
          <CardHeader className="pb-2">
            <CardDescription>Realisasi Disetujui</CardDescription>
            <CardTitle className="tabular text-xl">
              {formatRupiah(dashboard.budget.committedRupiah)}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Biaya riil berdasarkan PO terotorisasi (R7)
          </CardContent>
        </Card>

        <Card className="bg-surface">
          <CardHeader className="pb-2">
            <CardDescription>Sisa Dana Dibawa ke Periode Berikut (R8)</CardDescription>
            <CardTitle className="tabular text-xl text-primary">
              {formatRupiah(dashboard.budget.remainingRupiah)}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Per {formatWib(dashboard.asOf)}
          </CardContent>
        </Card>
      </div>

      <Card className="bg-surface">
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle className="text-base">Ringkasan Persetujuan &amp; Kepatuhan</CardTitle>
            <CardDescription>
              Daftar gerbang yang telah disetujui dan status verifikasi rantai audit.
            </CardDescription>
          </div>
          <FileBarChart2 className="h-5 w-5 text-primary" aria-hidden="true" />
        </CardHeader>
        <CardContent className="space-y-4">
          {verification ? (
            <div className="flex items-center justify-between rounded-xl border border-border bg-muted/30 px-4 py-3 text-xs">
              <span className="inline-flex items-center gap-2 font-medium text-foreground">
                <ShieldCheck className="h-4 w-4 text-pass" aria-hidden="true" />
                Integritas Jejak Audit ({verification.eventCount} peristiwa)
              </span>
              <Badge variant={verification.valid ? 'pass' : 'fail'}>
                {verification.valid ? 'Utuh' : 'Perlu Pemeriksaan'}
              </Badge>
            </div>
          ) : null}

          {approvedGates.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
              Belum ada gerbang berstatus {formatApprovalStatusLabel('APPROVED').toLowerCase()} pada
              periode ini.
            </p>
          ) : (
            <ul className="divide-y divide-border rounded-xl border border-border">
              {approvedGates.map((gate) => (
                <li
                  key={gate.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm"
                >
                  <div className="flex items-center gap-2">
                    <Badge variant="pass" className="px-2 py-0.5 text-xs">
                      {gate.gate}
                    </Badge>
                    <span className="font-medium text-foreground">{gate.summary}</span>
                  </div>
                  <span className="tabular text-xs text-muted-foreground">
                    {gate.decidedAt ? formatWib(gate.decidedAt) : '—'}
                  </span>
                </li>
              ))}
            </ul>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/30 p-4 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-2">
              <Lock className="h-4 w-4 text-primary" aria-hidden="true" />
              Penguncian permanen dilakukan melalui gerbang G5 oleh Kepala SPPG.
            </span>
            <Link href="/approvals" className="font-medium text-primary hover:underline">
              Buka Antrean G5 →
            </Link>
          </div>
        </CardContent>
      </Card>
    </>
  );
}
