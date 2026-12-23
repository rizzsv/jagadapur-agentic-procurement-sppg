'use client';

import {
  formatRupiah,
  formatWib,
  formatWibDate,
  type ApprovalSummaryView,
  type PeriodDashboard,
} from '@dapurjaga/shared';
import {
  ArrowRight,
  Bot,
  CalendarDays,
  CheckSquare,
  ChevronRight,
  Play,
  RefreshCw,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ApiError, fetchActiveDashboard, fetchApprovals, startAgentRun } from '@/lib/api';
import { getSession, subscribeSession } from '@/lib/auth';

function getServerSnapshot(): null {
  return null;
}

function statusVariant(status: string): 'pass' | 'warn' | 'fail' | 'neutral' {
  if (status === 'COMPLETED' || status === 'PASS' || status === 'APPROVED' || status === 'ACTIVE') {
    return 'pass';
  }
  if (
    status === 'WAITING_APPROVAL' ||
    status === 'RUNNING' ||
    status === 'PENDING' ||
    status === 'WARN'
  ) {
    return 'warn';
  }
  if (status === 'FAILED' || status === 'FAIL' || status === 'REJECTED') {
    return 'fail';
  }
  return 'neutral';
}

const STATE_STRIP = ['Rencana', 'Panggil Tool', 'Cek R1–R10', 'Gerbang G1', 'Selesai'] as const;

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
      if (err instanceof ApiError) {
        setError(`${err.code}: ${err.message}`);
      } else {
        setError('Gagal memuat ringkasan periode dari API.');
      }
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
      const nextDate = dashboard.nextServiceDate?.serviceDate;
      const goal = nextDate
        ? `Siapkan belanja untuk tanggal layanan ${nextDate} pada periode ${String(dashboard.sequence)} SPPG Melati.`
        : `Siapkan rencana belanja periode ${String(dashboard.sequence)} SPPG Melati.`;
      const started = await startAgentRun(session.accessToken, {
        goal,
        ...(nextDate ? { serviceDates: [nextDate] } : {}),
      });
      router.push(`/runs/${started.runId}`);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(`${err.code}: ${err.message}`);
      } else {
        setError('Gagal memulai eksekusi agen.');
      }
      setStartingRun(false);
    }
  }

  if (!session) {
    return (
      <div className="rounded-3xl bg-grouped p-8 text-center">
        <p className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
          SPPG Melati · Demo Interaktif
        </p>
        <h1 className="mt-2 text-2xl font-bold tracking-[-0.03em] text-foreground">
          Masuk dengan Peran Demo
        </h1>
        <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
          Pilih Rina (Pengawas Keuangan), Dimas (Kepala SPPG), atau Mitra untuk melihat pagu periode
          dan menguji gerbang persetujuan.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Link
            href="/login"
            className="inline-flex h-10 items-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-xs"
          >
            Pilih Peran Demo
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
          <Link
            href="/runs/demo"
            className="inline-flex h-10 items-center gap-2 rounded-full bg-surface px-5 text-sm font-semibold text-foreground shadow-xs"
          >
            Putar Rekaman Agen (SSE)
          </Link>
        </div>
      </div>
    );
  }

  const remainingIsNegative = dashboard ? dashboard.budget.remainingRupiah.startsWith('-') : false;

  return (
    <div className="space-y-8">
      {/* Apple Editorial Top Header */}
      <div className="flex flex-col justify-between gap-4 border-b border-border pb-6 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-medium text-muted-foreground">
            SPPG Melati ·{' '}
            {dashboard
              ? `${formatWibDate(dashboard.startDate)} – ${formatWibDate(dashboard.endDate)}`
              : 'Memuat periode...'}
          </p>
          <h1 className="mt-1 text-3xl font-bold tracking-[-0.035em] text-foreground">
            {dashboard ? `Periode ${String(dashboard.sequence)}` : 'Ringkasan Periode'}
          </h1>
          {dashboard ? (
            <p className="mt-1 text-xs text-muted-foreground">
              Data per <span className="tabular font-medium">{formatWib(dashboard.asOf)}</span>
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="md"
            disabled={loading}
            onClick={() => {
              void loadData();
            }}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Segarkan
          </Button>
          {session.user.role === 'PENGAWAS_KEUANGAN' ? (
            <Button
              variant="primary"
              size="md"
              disabled={startingRun || !dashboard}
              onClick={() => {
                void handleStartRun();
              }}
            >
              <Play className="h-3.5 w-3.5" />
              {startingRun ? 'Memulai Agen...' : 'Siapkan Belanja Besok'}
            </Button>
          ) : (
            <Link
              href="/approvals"
              className="inline-flex h-9 items-center gap-2 rounded-full bg-primary px-4 text-[13px] font-semibold text-primary-foreground shadow-xs"
            >
              <CheckSquare className="h-3.5 w-3.5" />
              Antrean Persetujuan ({pendingApprovals.length})
            </Link>
          )}
        </div>
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-2xl bg-fail-surface px-4 py-3 text-sm font-medium text-fail"
        >
          {error}
        </div>
      ) : null}

      {loading && !dashboard ? (
        <div className="space-y-4">
          <div className="h-28 animate-pulse rounded-2xl bg-grouped" />
          <div className="h-44 animate-pulse rounded-2xl bg-grouped" />
        </div>
      ) : dashboard ? (
        <>
          {/* Hero Budget Display (Apple pure-white spacious metric, no heavy box) */}
          <section className="space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-muted-foreground">
                  Sisa Pagu Bahan Periode 10 Hari
                </p>
                <p
                  className={`tabular mt-1 text-4xl font-bold tracking-[-0.04em] sm:text-[42px] ${
                    remainingIsNegative ? 'text-fail' : 'text-foreground'
                  }`}
                >
                  {formatRupiah(dashboard.budget.remainingRupiah)}
                </p>
              </div>
              <Badge variant={remainingIsNegative ? 'fail' : 'pass'} className="border-none">
                {remainingIsNegative ? 'Melebihi Pagu' : 'Dalam Batas Pagu'}
              </Badge>
            </div>

            <dl className="grid grid-cols-1 gap-3 rounded-2xl bg-grouped p-4 sm:grid-cols-3">
              <div>
                <dt className="text-[11.5px] font-medium text-muted-foreground">Total Pagu</dt>
                <dd className="tabular mt-0.5 text-base font-semibold text-foreground">
                  {formatRupiah(dashboard.budget.budgetTotalRupiah)}
                </dd>
              </div>
              <div>
                <dt className="text-[11.5px] font-medium text-muted-foreground">
                  Komitmen Disetujui
                </dt>
                <dd className="tabular mt-0.5 text-base font-semibold text-foreground">
                  {formatRupiah(dashboard.budget.committedRupiah)}
                </dd>
              </div>
              <div>
                <dt className="text-[11.5px] font-medium text-muted-foreground">
                  Draf Agen (Menunggu G1)
                </dt>
                <dd className="tabular mt-0.5 text-base font-semibold text-warn">
                  {formatRupiah(dashboard.budget.draftedRupiah)}
                </dd>
              </div>
            </dl>
          </section>

          {/* Next Service Date — Apple Inset Hairline List */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-foreground">
                Jadwal Layanan Berikutnya
              </h2>
              <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                <CalendarDays className="h-3.5 w-3.5 text-primary" />
                {dashboard.nextServiceDate
                  ? formatWibDate(dashboard.nextServiceDate.serviceDate)
                  : 'Selesai'}
              </span>
            </div>

            {dashboard.nextServiceDate ? (
              <div className="border-t border-border">
                {dashboard.nextServiceDate.groups.map((group) => (
                  <div
                    key={group.groupCode}
                    className="flex items-center justify-between border-b border-border/60 py-3 text-sm"
                  >
                    <div>
                      <p className="font-medium text-foreground">{group.groupCode}</p>
                      <p className="tabular text-xs text-muted-foreground">
                        {group.portions.toLocaleString('id-ID')} porsi ×{' '}
                        {formatRupiah(group.budgetPerPortionRupiah)}
                      </p>
                    </div>
                    <span className="tabular font-semibold text-foreground">
                      {formatRupiah(
                        String(BigInt(group.portions) * BigInt(group.budgetPerPortionRupiah)),
                      )}
                    </span>
                  </div>
                ))}
                <div className="flex items-center justify-between py-3 text-sm">
                  <span className="font-medium text-muted-foreground">
                    Total {dashboard.nextServiceDate.portionsTotal.toLocaleString('id-ID')} porsi
                  </span>
                  <span className="tabular font-bold text-primary">
                    {formatRupiah(dashboard.nextServiceDate.budgetRupiah)}
                  </span>
                </div>
              </div>
            ) : (
              <p className="rounded-2xl bg-grouped p-4 text-sm text-muted-foreground">
                Tidak ada hari layanan tersisa pada periode ini. Lanjutkan ke penutupan laporan G5.
              </p>
            )}
          </section>

          {/* Pending Approvals — Apple Hairline List */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-foreground">
                Menunggu Persetujuan Manusia
              </h2>
              <Link
                href="/approvals"
                className="text-xs font-semibold text-primary hover:underline"
              >
                Lihat semua ({pendingApprovals.length})
              </Link>
            </div>

            {pendingApprovals.length === 0 ? (
              <p className="rounded-2xl bg-grouped p-4 text-sm text-muted-foreground">
                Semua gerbang bersih — belum ada pengajuan yang tertahan.
              </p>
            ) : (
              <div className="border-t border-border">
                {pendingApprovals.slice(0, 4).map((item) => (
                  <Link
                    key={item.id}
                    href={`/approvals/${item.id}`}
                    className="flex items-center justify-between gap-3 border-b border-border/60 py-3.5 transition-colors hover:bg-foreground/[0.02]"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <Badge variant="warn" className="border-none px-2 py-0.5 text-[11px]">
                          {item.gate}
                        </Badge>
                        <p className="truncate text-sm font-medium text-foreground">
                          {item.summary}
                        </p>
                      </div>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        Berlaku s.d. <span className="tabular">{formatWib(item.expiresAt)}</span>
                      </p>
                    </div>
                    <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                  </Link>
                ))}
              </div>
            )}
          </section>

          {/* Last Agent Run + State Strip */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-foreground">
                Eksekusi Agen Terakhir
              </h2>
              <Link
                href="/runs/demo"
                className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
              >
                <Bot className="h-3.5 w-3.5" />
                Putar Rekaman SSE
              </Link>
            </div>

            <div className="rounded-2xl bg-grouped p-5">
              <div className="flex flex-wrap items-center gap-1.5">
                {STATE_STRIP.map((step, idx) => (
                  <span
                    key={step}
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      dashboard.lastRun && idx < 4
                        ? 'bg-pass-surface text-pass'
                        : 'bg-surface text-muted-foreground'
                    }`}
                  >
                    {step}
                  </span>
                ))}
              </div>

              {dashboard.lastRun ? (
                <div className="mt-4 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      variant={statusVariant(dashboard.lastRun.status)}
                      className="border-none"
                    >
                      {dashboard.lastRun.status}
                    </Badge>
                    {dashboard.lastRun.complianceVerdict ? (
                      <Badge
                        variant={statusVariant(dashboard.lastRun.complianceVerdict)}
                        className="border-none"
                      >
                        Aturan: {dashboard.lastRun.complianceVerdict}
                      </Badge>
                    ) : null}
                  </div>
                  <p className="text-sm font-medium text-foreground">{dashboard.lastRun.goal}</p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Link
                      href={`/runs/${dashboard.lastRun.runId}`}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full bg-foreground px-3.5 text-xs font-semibold text-surface"
                    >
                      Buka Panel Langkah
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                    <Link
                      href={`/audit/${dashboard.lastRun.runId}`}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full bg-surface px-3.5 text-xs font-semibold text-foreground shadow-xs"
                    >
                      Replay Audit
                    </Link>
                  </div>
                </div>
              ) : (
                <p className="mt-3 text-sm text-muted-foreground">
                  Belum ada run agen di periode ini. Klik <strong>Siapkan Belanja Besok</strong>{' '}
                  atau putar rekaman SSE contoh.
                </p>
              )}
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
