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
      <div className="rounded-2xl border border-border bg-surface p-6">
        <h1 className="text-lg font-semibold tracking-[-0.02em] text-foreground">
          Masuk untuk Membuka Laporan Periode
        </h1>
        <p className="mt-1.5 text-sm text-muted-foreground">
          Laporan merangkum penggunaan anggaran, sisa dana bawaan, dan seluruh persetujuan periode
          10 hari.
        </p>
        <Link
          href="/login"
          className="mt-5 inline-flex h-9 items-center gap-2 rounded-full bg-primary px-4 text-[13px] font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
        >
          Masuk Demo
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <header className="flex flex-col justify-between gap-4 border-b border-border pb-6 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-[26px] leading-tight font-semibold tracking-[-0.025em] text-foreground">
            {dashboard ? `Laporan Periode ${String(dashboard.sequence)}` : 'Laporan Periode'}
          </h1>
          {dashboard ? (
            <p className="mt-1 text-sm text-muted-foreground">
              {formatWibDate(dashboard.startDate)} – {formatWibDate(dashboard.endDate)} · Status:{' '}
              <strong className="font-medium text-foreground">
                {formatPeriodStatusLabel(dashboard.status)}
              </strong>
            </p>
          ) : (
            <p className="mt-1 text-sm text-muted-foreground">
              Ringkasan pertanggungjawaban belanja dapur periode 10 hari.
            </p>
          )}
        </div>

        <div className="flex flex-wrap gap-2 print:hidden">
          <Button
            variant="secondary"
            disabled={loading}
            onClick={() => {
              void loadReport();
            }}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Muat Ulang
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              window.print();
            }}
          >
            <Printer className="h-3.5 w-3.5" aria-hidden="true" />
            Cetak / Simpan PDF
          </Button>
        </div>
      </header>

      {error ? (
        <div
          role="alert"
          className="rounded-2xl border border-fail/25 bg-fail-surface px-4 py-3 text-sm text-fail"
        >
          {error}
        </div>
      ) : null}

      {loading && !dashboard ? (
        <div className="space-y-4">
          <div className="h-28 animate-pulse rounded-2xl bg-grouped" />
          <div className="h-48 animate-pulse rounded-2xl bg-grouped" />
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
