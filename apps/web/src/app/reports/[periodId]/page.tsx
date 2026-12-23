'use client';

import {
  formatRupiah,
  formatWib,
  formatWibDate,
  type ApprovalSummaryView,
  type AuditVerification,
  type PeriodDashboard,
} from '@dapurjaga/shared';
import {
  ArrowRight,
  FileBarChart2,
  Lock,
  Printer,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  ApiError,
  fetchActiveDashboard,
  fetchApprovals,
  fetchAuditVerification,
  fetchPeriodDashboard,
} from '@/lib/api';
import { getSession, subscribeSession } from '@/lib/auth';

function getServerSnapshot(): null {
  return null;
}

export default function PeriodReportPage() {
  const params = useParams<{ periodId: string }>();
  const periodId = params.periodId;
  const session = useSyncExternalStore(subscribeSession, getSession, getServerSnapshot);

  const [dashboard, setDashboard] = useState<PeriodDashboard | null>(null);
  const [approvedGates, setApprovedGates] = useState<readonly ApprovalSummaryView[]>([]);
  const [verification, setVerification] = useState<AuditVerification | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadReport = useCallback(async () => {
    if (!session) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [dash, approved, verify] = await Promise.all([
        periodId === 'active'
          ? fetchActiveDashboard(session.accessToken)
          : fetchPeriodDashboard(session.accessToken, periodId),
        fetchApprovals(session.accessToken, 'APPROVED'),
        fetchAuditVerification(session.accessToken),
      ]);
      setDashboard(dash);
      setApprovedGates(approved.data);
      setVerification(verify);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(`${err.code}: ${err.message}`);
      } else {
        setError('Gagal memuat laporan periode.');
      }
    } finally {
      setLoading(false);
    }
  }, [session, periodId]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  if (!session) {
    return (
      <Card className="bg-surface">
        <CardHeader>
          <CardTitle>Masuk untuk Membuka Laporan Periode</CardTitle>
          <CardDescription>
            Laporan merangkum realisasi belanja, sisa dana (R8), dan pengecualian sebelum dikunci di
            G5.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Link
            href="/login"
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            Masuk Peran Demo
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
            Pertanggungjawaban 10 Hari · Gerbang G5
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-foreground">
            {dashboard ? `Laporan Periode ${String(dashboard.sequence)}` : 'Laporan Periode'}
          </h1>
          {dashboard ? (
            <p className="mt-1 text-sm text-muted-foreground">
              {formatWibDate(dashboard.startDate)} – {formatWibDate(dashboard.endDate)} · Status:{' '}
              <strong>{dashboard.status}</strong>
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap gap-2 print:hidden">
          <Button
            variant="secondary"
            disabled={loading}
            onClick={() => {
              void loadReport();
            }}
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Muat Ulang
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              window.print();
            }}
          >
            <Printer className="h-4 w-4" aria-hidden="true" />
            Cetak / Simpan PDF
          </Button>
        </div>
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-xl border border-fail/30 bg-fail-surface px-4 py-3 text-sm text-fail"
        >
          {error}
        </div>
      ) : null}

      {dashboard ? (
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
                Periode 10 hari · SPPG Melati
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
                  Belum ada gerbang berstatus APPROVED pada periode ini.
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
      ) : null}
    </div>
  );
}
