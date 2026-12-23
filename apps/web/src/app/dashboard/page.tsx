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
  Play,
  RefreshCw,
  ShieldAlert,
  Wallet,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ApiError, fetchActiveDashboard, fetchApprovals, startAgentRun } from '@/lib/api';
import { getSession, subscribeSession } from '@/lib/auth';

function getServerSnapshot(): null {
  return null;
}

function statusVariant(status: string): 'pass' | 'warn' | 'fail' | 'neutral' {
  if (status === 'COMPLETED' || status === 'PASS' || status === 'APPROVED' || status === 'ACTIVE') {
    return 'pass';
  }
  if (status === 'WAITING_APPROVAL' || status === 'RUNNING' || status === 'PENDING' || status === 'WARN') {
    return 'warn';
  }
  if (status === 'FAILED' || status === 'FAIL' || status === 'REJECTED') {
    return 'fail';
  }
  return 'neutral';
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
      <Card className="bg-surface">
        <CardHeader>
          <CardTitle>Masuk Peran Demo Terlebih Dahulu</CardTitle>
          <CardDescription>
            Pilih peran Pengawas Keuangan, Kepala SPPG, atau Mitra untuk membuka data periode aktif
            SPPG Melati.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-3">
          <Link
            href="/login"
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            Ke Halaman Login Demo
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
          <Link
            href="/runs/demo"
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-surface px-4 text-sm font-medium text-foreground hover:bg-muted"
          >
            Putar Contoh Agen (Tanpa Login)
          </Link>
        </CardContent>
      </Card>
    );
  }

  const remainingIsNegative = dashboard ? dashboard.budget.remainingRupiah.startsWith('-') : false;

  return (
    <div className="space-y-6">
      {/* Top Action Bar */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
            Ringkasan Operasional · SPPG Melati
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-foreground">
            {dashboard ? `Periode ${String(dashboard.sequence)}` : 'Memuat Periode Aktif...'}
          </h1>
          {dashboard ? (
            <p className="mt-1 text-sm text-muted-foreground">
              {formatWibDate(dashboard.startDate)} – {formatWibDate(dashboard.endDate)} · Data per{' '}
              <span className="tabular font-medium text-foreground">
                {formatWib(dashboard.asOf)}
              </span>
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            variant="secondary"
            size="md"
            disabled={loading}
            onClick={() => {
              void loadData();
            }}
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Muat Ulang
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
              <Play className="h-4 w-4" aria-hidden="true" />
              {startingRun ? 'Memulai Agen...' : 'Siapkan Belanja Besok'}
            </Button>
          ) : (
            <Link
              href="/approvals"
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              <CheckSquare className="h-4 w-4" aria-hidden="true" />
              Buka Antrean Persetujuan ({pendingApprovals.length})
            </Link>
          )}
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
        <div className="grid gap-4 md:grid-cols-3">
          {[1, 2, 3].map((item) => (
            <div
              key={item}
              className="h-36 animate-pulse rounded-card border border-border bg-muted/60"
            />
          ))}
        </div>
      ) : dashboard ? (
        <>
          {/* Asymmetric Bento: Budget (wide) + Next Service Day (narrow) */}
          <div className="grid gap-4 lg:grid-cols-12">
            <Card className="bg-surface lg:col-span-7">
              <CardHeader className="flex-row items-center justify-between space-y-0 pb-4">
                <div>
                  <CardDescription>Pagu &amp; Realisasi Bahan Periode</CardDescription>
                  <CardTitle className="tabular mt-1 text-2xl">
                    {formatRupiah(dashboard.budget.remainingRupiah)}
                  </CardTitle>
                </div>
                <Badge variant={remainingIsNegative ? 'fail' : 'pass'}>
                  {remainingIsNegative ? 'Melebihi Pagu' : 'Sisa Pagu'}
                </Badge>
              </CardHeader>
              <CardContent>
                <dl className="grid grid-cols-1 gap-3 border-t border-border pt-4 sm:grid-cols-3">
                  <div>
                    <dt className="text-xs text-muted-foreground">Total Pagu 10 Hari</dt>
                    <dd className="tabular mt-1 text-sm font-semibold text-foreground">
                      {formatRupiah(dashboard.budget.budgetTotalRupiah)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Komitmen Disetujui</dt>
                    <dd className="tabular mt-1 text-sm font-semibold text-foreground">
                      {formatRupiah(dashboard.budget.committedRupiah)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Draf Agen (Belum Disetujui)</dt>
                    <dd className="tabular mt-1 text-sm font-semibold text-warn">
                      {formatRupiah(dashboard.budget.draftedRupiah)}
                    </dd>
                  </div>
                </dl>
                <p className="mt-3 text-xs text-muted-foreground">
                  Draf agen ditampilkan terpisah dan tidak mengurangi sisa pagu sampai disetujui di
                  gerbang G1.
                </p>
              </CardContent>
            </Card>

            <Card className="bg-surface lg:col-span-5">
              <CardHeader className="flex-row items-center justify-between space-y-0 pb-4">
                <div>
                  <CardDescription>Jadwal Layanan Berikutnya</CardDescription>
                  <CardTitle className="mt-1 text-xl">
                    {dashboard.nextServiceDate
                      ? formatWibDate(dashboard.nextServiceDate.serviceDate)
                      : 'Tidak ada jadwal tersisa'}
                  </CardTitle>
                </div>
                <CalendarDays className="h-5 w-5 text-primary" aria-hidden="true" />
              </CardHeader>
              <CardContent>
                {dashboard.nextServiceDate ? (
                  <div className="space-y-3 border-t border-border pt-4">
                    <div className="flex items-baseline justify-between">
                      <span className="text-xs text-muted-foreground">Total Porsi</span>
                      <span className="tabular text-base font-semibold text-foreground">
                        {dashboard.nextServiceDate.portionsTotal.toLocaleString('id-ID')} porsi
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {dashboard.nextServiceDate.groups.map((group) => (
                        <div
                          key={group.groupCode}
                          className="flex items-center justify-between rounded-lg bg-muted/60 px-3 py-1.5 text-xs"
                        >
                          <span className="font-medium text-foreground">{group.groupCode}</span>
                          <span className="tabular text-muted-foreground">
                            {group.portions.toLocaleString('id-ID')} ×{' '}
                            {formatRupiah(group.budgetPerPortionRupiah)}
                          </span>
                        </div>
                      ))}
                    </div>
                    <div className="flex items-center justify-between border-t border-border pt-2.5 text-xs">
                      <span className="text-muted-foreground">Pagu Hari Layanan</span>
                      <span className="tabular font-semibold text-primary">
                        {formatRupiah(dashboard.nextServiceDate.budgetRupiah)}
                      </span>
                    </div>
                  </div>
                ) : (
                  <p className="border-t border-border pt-4 text-sm text-muted-foreground">
                    Seluruh hari layanan pada periode ini sudah selesai. Lanjutkan ke penutupan
                    laporan periode (G5).
                  </p>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Bottom Split: Pending Approvals + Last Agent Run */}
          <div className="grid gap-4 lg:grid-cols-12">
            <Card className="bg-surface lg:col-span-6">
              <CardHeader className="flex-row items-center justify-between space-y-0">
                <div>
                  <CardTitle className="text-base">Antrean Persetujuan (G1–G5)</CardTitle>
                  <CardDescription>
                    Aksi uang dan pihak luar tertahan sampai manusia menyetujui.
                  </CardDescription>
                </div>
                <Badge variant={pendingApprovals.length > 0 ? 'warn' : 'pass'}>
                  {pendingApprovals.length} menunggu
                </Badge>
              </CardHeader>
              <CardContent className="space-y-3">
                {pendingApprovals.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
                    Belum ada permintaan persetujuan yang menunggu.
                  </p>
                ) : (
                  pendingApprovals.slice(0, 4).map((item) => (
                    <Link
                      key={item.id}
                      href={`/approvals/${item.id}`}
                      className="flex items-center justify-between gap-3 rounded-xl border border-border p-3.5 transition-colors hover:border-primary/40 hover:bg-muted/40"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <Badge variant="warn" className="px-2 py-0.5 text-xs">
                            {item.gate}
                          </Badge>
                          <span className="truncate text-sm font-medium text-foreground">
                            {item.summary}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground">
                          Kedaluwarsa: <span className="tabular">{formatWib(item.expiresAt)}</span>
                        </p>
                      </div>
                      <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                    </Link>
                  ))
                )}

                <Link
                  href="/approvals"
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
                >
                  Lihat semua antrean persetujuan
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </CardContent>
            </Card>

            <Card className="bg-surface lg:col-span-6">
              <CardHeader className="flex-row items-center justify-between space-y-0">
                <div>
                  <CardTitle className="text-base">Eksekusi Agen Terakhir</CardTitle>
                  <CardDescription>
                    Rencana langkah, pemanggilan tool, dan putusan aturan R1–R10.
                  </CardDescription>
                </div>
                <Bot className="h-5 w-5 text-primary" aria-hidden="true" />
              </CardHeader>
              <CardContent className="space-y-4">
                {dashboard.lastRun ? (
                  <div className="space-y-3 rounded-xl border border-border bg-muted/40 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Badge variant={statusVariant(dashboard.lastRun.status)}>
                        {dashboard.lastRun.status}
                      </Badge>
                      {dashboard.lastRun.complianceVerdict ? (
                        <Badge variant={statusVariant(dashboard.lastRun.complianceVerdict)}>
                          Kepatuhan: {dashboard.lastRun.complianceVerdict}
                        </Badge>
                      ) : null}
                    </div>
                    <p className="text-sm font-medium text-foreground">{dashboard.lastRun.goal}</p>
                    <p className="text-xs text-muted-foreground">
                      Mulai: <span className="tabular">{formatWib(dashboard.lastRun.startedAt)}</span>
                    </p>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <Link
                        href={`/runs/${dashboard.lastRun.runId}`}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90"
                      >
                        Buka Panel Langkah Agen
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                      <Link
                        href={`/audit/${dashboard.lastRun.runId}`}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-muted"
                      >
                        Replay Audit
                      </Link>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-border p-5 text-center">
                    <p className="text-sm text-muted-foreground">
                      Belum ada run agen di periode ini.
                    </p>
                    <div className="mt-3 flex flex-wrap justify-center gap-2">
                      <Link
                        href="/runs/demo"
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-muted"
                      >
                        <Wallet className="h-3.5 w-3.5 text-primary" />
                        Putar Contoh Alur Agen (SSE)
                      </Link>
                    </div>
                  </div>
                )}

                <div className="flex items-start gap-2.5 rounded-xl border border-border bg-surface px-3.5 py-2.5 text-xs text-muted-foreground">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                  <span>
                    Mode uji juri tersedia di setiap kartu persetujuan untuk membuktikan penolakan
                    saat hash diubah atau peran tidak berwenang.
                  </span>
                </div>
              </CardContent>
            </Card>
          </div>
        </>
      ) : null}
    </div>
  );
}
