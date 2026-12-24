'use client';

import {
  formatWibDate,
  type ApprovalSummaryView,
  type AuditVerification,
  type PeriodDashboard,
} from '@dapurjaga/shared';
import { ArrowRight, Printer, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { PeriodReportView } from '@/features/reports/period-report-view';
import {
  ApiError,
  fetchActiveDashboard,
  fetchApprovals,
  fetchAuditVerification,
  fetchPeriodDashboard,
} from '@/lib/api';
import { getSession, subscribeSession } from '@/lib/auth';
import { formatPeriodStatusLabel } from '@/lib/labels';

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
      setError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Gagal memuat laporan periode.',
      );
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
              <strong>{formatPeriodStatusLabel(dashboard.status)}</strong>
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

      {loading && !dashboard ? (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-28 animate-pulse rounded-card bg-muted/60" />
            ))}
          </div>
          <div className="h-48 animate-pulse rounded-card bg-muted/60" />
        </div>
      ) : dashboard ? (
        <PeriodReportView
          dashboard={dashboard}
          approvedGates={approvedGates}
          verification={verification}
          sppgName={session.sppgName ?? 'Dapur SPPG'}
        />
      ) : null}
    </div>
  );
}
