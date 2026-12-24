'use client';

import {
  formatWib,
  formatWibDate,
  type ApprovalSummaryView,
  type PeriodDashboard,
} from '@dapurjaga/shared';
import { CheckSquare, Play, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { Button } from '@/components/ui/button';
import { BudgetSummary } from '@/features/dashboard/budget-summary';
import {
  DashboardUnauthenticatedState,
  LastRunSection,
  PendingApprovalsSection,
} from '@/features/dashboard/dashboard-sections';
import { NextServiceList } from '@/features/dashboard/next-service-list';
import { ApiError, fetchActiveDashboard, fetchApprovals, startAgentRun } from '@/lib/api';
import { getSession, subscribeSession } from '@/lib/auth';

function getServerSnapshot(): null {
  return null;
}

function formatError(err: unknown, fallback: string): string {
  return err instanceof ApiError ? `${err.code}: ${err.message}` : fallback;
}

export default function DashboardPage() {
  const router = useRouter();
  const session = useSyncExternalStore(subscribeSession, getSession, getServerSnapshot);
  const [dashboard, setDashboard] = useState<PeriodDashboard | null>(null);
  const [pendingApprovals, setPendingApprovals] = useState<readonly ApprovalSummaryView[]>([]);
  const [loading, setLoading] = useState(true);
  const [startingRun, setStartingRun] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!session) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [dash, approvals] = await Promise.all([
        fetchActiveDashboard(session.accessToken),
        fetchApprovals(session.accessToken, 'PENDING'),
      ]);
      setDashboard(dash);
      setPendingApprovals(approvals.data);
    } catch (err) {
      setError(formatError(err, 'Gagal memuat ringkasan periode dari server.'));
    } finally {
      setLoading(false);
    }
  }, [session]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleStartRun(): Promise<void> {
    if (!session || !dashboard) return;
    setStartingRun(true);
    setError(null);
    try {
      const sppgName = session.sppgName ?? 'Dapur SPPG';
      const nextDate = dashboard.nextServiceDate?.serviceDate;
      const goal = nextDate
        ? `Siapkan belanja untuk tanggal layanan ${nextDate} pada periode ${String(dashboard.sequence)} ${sppgName}.`
        : `Siapkan rencana belanja periode ${String(dashboard.sequence)} ${sppgName}.`;
      const started = await startAgentRun(session.accessToken, {
        goal,
        ...(nextDate ? { serviceDates: [nextDate] } : {}),
      });
      router.push(`/runs/${started.runId}`);
    } catch (err) {
      setError(formatError(err, 'Gagal menjalankan asisten belanja.'));
      setStartingRun(false);
    }
  }

  if (!session) return <DashboardUnauthenticatedState />;

  return (
    <div className="space-y-9">
      <div className="flex flex-col justify-between gap-4 border-b border-border pb-6 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-medium text-muted-foreground">
            {session.sppgName ?? 'Dapur SPPG'} ·{' '}
            {dashboard
              ? `${formatWibDate(dashboard.startDate)} – ${formatWibDate(dashboard.endDate)}`
              : 'Memuat periode…'}
          </p>
          <h1 className="mt-1 text-3xl font-bold tracking-[-0.035em] text-foreground">
            {dashboard ? `Periode ${String(dashboard.sequence)}` : 'Ringkasan'}
          </h1>
          {dashboard ? (
            <p className="mt-1 text-xs text-subtle">
              Diperbarui <span className="tabular font-medium">{formatWib(dashboard.asOf)}</span>
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="md" disabled={loading} onClick={() => void loadData()}>
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Segarkan
          </Button>
          {session.user.role === 'PENGAWAS_KEUANGAN' ? (
            <Button
              variant="primary"
              size="md"
              disabled={startingRun || !dashboard}
              onClick={() => void handleStartRun()}
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              {startingRun ? 'Menyiapkan…' : 'Siapkan Belanja Besok'}
            </Button>
          ) : (
            <Link
              href="/approvals"
              className="inline-flex h-9 items-center gap-2 rounded-full bg-primary px-4 text-[13px] font-medium text-primary-foreground shadow-xs transition-opacity hover:opacity-90"
            >
              <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
              Persetujuan ({pendingApprovals.length})
            </Link>
          )}
        </div>
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-2xl border border-fail/20 bg-fail-surface px-4 py-3 text-sm font-medium text-fail"
        >
          {error}
        </div>
      ) : null}

      {loading && !dashboard ? (
        <div role="status" aria-label="Memuat ringkasan periode" className="space-y-4">
          <div className="h-32 animate-pulse rounded-2xl bg-grouped" />
          <div className="h-44 animate-pulse rounded-2xl bg-grouped" />
        </div>
      ) : dashboard ? (
        <>
          <BudgetSummary budget={dashboard.budget} />
          <NextServiceList nextServiceDate={dashboard.nextServiceDate} />
          <PendingApprovalsSection approvals={pendingApprovals} />
          <LastRunSection lastRun={dashboard.lastRun} />
        </>
      ) : null}
    </div>
  );
}
