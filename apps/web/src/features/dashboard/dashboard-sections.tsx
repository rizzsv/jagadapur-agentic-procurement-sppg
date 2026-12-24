import { formatWib, type ApprovalSummaryView, type DashboardLastRun } from '@dapurjaga/shared';
import { ArrowRight, ChevronRight, ShieldCheck, Sparkles } from 'lucide-react';
import Link from 'next/link';

import { Badge } from '@/components/ui/badge';
import { formatGateLabel, formatRunStatusLabel, formatVerdictLabel } from '@/lib/labels';

const PROGRESS_STEPS = ['Rencana', 'Cari Harga', 'Cek Aturan', 'Persetujuan', 'Selesai'] as const;

const PASS_STATUSES = new Set(['COMPLETED', 'PASS', 'APPROVED', 'ACTIVE']);
const WARN_STATUSES = new Set([
  'WAITING_APPROVAL',
  'RUNNING',
  'PENDING',
  'WARN',
  'PASS_WITH_WARNINGS',
  'NEEDS_EXCEPTION',
  'STOPPED',
  'RESUMABLE',
]);
const FAIL_STATUSES = new Set(['FAILED', 'FAIL', 'REJECTED', 'BLOCKED']);

function statusVariant(status: string): 'pass' | 'warn' | 'fail' | 'neutral' {
  if (PASS_STATUSES.has(status)) return 'pass';
  if (WARN_STATUSES.has(status)) return 'warn';
  if (FAIL_STATUSES.has(status)) return 'fail';
  return 'neutral';
}

function progressPillClass(status: string | undefined, idx: number): string {
  if (status === 'COMPLETED') return 'bg-pass-surface text-pass';
  if (status === 'WAITING_APPROVAL') {
    if (idx < 3) return 'bg-pass-surface text-pass';
    return idx === 3 ? 'bg-warn-surface text-warn' : 'bg-grouped text-muted-foreground';
  }
  if (status === 'RUNNING') {
    if (idx < 2) return 'bg-pass-surface text-pass';
    return idx === 2 ? 'bg-warn-surface text-warn' : 'bg-grouped text-muted-foreground';
  }
  if (status === 'FAILED' && idx === 0) return 'bg-fail-surface text-fail';
  return 'bg-grouped text-muted-foreground';
}

export function DashboardUnauthenticatedState() {
  return (
    <div className="apple-platter p-8 text-center sm:p-10">
      <div className="apple-app-icon mx-auto flex h-12 w-12 items-center justify-center rounded-[14px] text-primary-foreground">
        <ShieldCheck className="h-6 w-6" aria-hidden="true" />
      </div>
      <p className="mt-4 text-xs font-medium tracking-[0.04em] text-subtle uppercase">
        Dapur SPPG · Demo Interaktif
      </p>
      <h1 className="mt-1.5 text-2xl font-bold tracking-[-0.03em] text-foreground">
        Masuk dengan Peran Demo
      </h1>
      <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">
        Pilih Rina (Pengawas Keuangan), Dimas (Kepala SPPG), atau Perwakilan Mitra untuk melihat
        ringkasan pagu dan mencoba alur persetujuan belanja.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-2.5">
        <Link
          href="/login"
          className="inline-flex h-10 items-center gap-2 rounded-full bg-primary px-5 text-sm font-medium text-primary-foreground shadow-xs transition-opacity hover:opacity-90"
        >
          Pilih Peran Demo
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
        <Link
          href="/runs/demo"
          className="inline-flex h-10 items-center gap-2 rounded-full bg-grouped px-5 text-sm font-medium text-foreground transition-colors hover:bg-foreground/[0.08]"
        >
          Lihat Simulasi Belanja
        </Link>
      </div>
    </div>
  );
}

export function PendingApprovalsSection({
  approvals,
}: {
  readonly approvals: readonly ApprovalSummaryView[];
}) {
  return (
    <section aria-label="Menunggu persetujuan" className="space-y-3">
      <div className="flex items-center justify-between gap-3 px-1">
        <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-foreground">
          Menunggu Persetujuan
        </h2>
        <Link href="/approvals" className="text-xs font-semibold text-primary hover:underline">
          Lihat semua ({approvals.length})
        </Link>
      </div>
      {approvals.length === 0 ? (
        <div className="apple-platter px-6 py-5 text-sm text-muted-foreground">
          Tidak ada pengajuan yang menunggu persetujuan saat ini.
        </div>
      ) : (
        <div className="apple-platter divide-y divide-border overflow-hidden">
          {approvals.slice(0, 4).map((item) => (
            <Link
              key={item.id}
              href={`/approvals/${item.id}`}
              className="flex items-center justify-between gap-4 px-6 py-4 transition-colors hover:bg-grouped/50"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-foreground">
                    {formatGateLabel(item.gate)}
                  </span>
                  <Badge variant="warn" className="border-none px-2 py-0 text-[11px]">
                    {item.gate}
                  </Badge>
                </div>
                <p className="mt-0.5 truncate text-sm font-medium text-foreground">
                  {item.summary}
                </p>
                <p className="mt-0.5 text-xs text-subtle">
                  Batas waktu <span className="tabular">{formatWib(item.expiresAt)}</span>
                </p>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0 text-subtle" aria-hidden="true" />
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}

export function LastRunSection({ lastRun }: { readonly lastRun: DashboardLastRun | null }) {
  return (
    <section aria-label="Aktivitas asisten belanja terakhir" className="space-y-3">
      <div className="flex items-center justify-between gap-3 px-1">
        <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-foreground">
          Aktivitas Asisten Terakhir
        </h2>
        <Link
          href="/runs/demo"
          className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
        >
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          Lihat Simulasi
        </Link>
      </div>
      <div className="apple-platter p-6">
        <div className="flex flex-wrap items-center gap-1.5">
          {PROGRESS_STEPS.map((step, idx) => (
            <span
              key={step}
              className={`rounded-full px-3 py-1 text-[11.5px] font-medium ${progressPillClass(lastRun?.status, idx)}`}
            >
              {step}
            </span>
          ))}
        </div>
        {lastRun ? (
          <div className="mt-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={statusVariant(lastRun.status)} className="border-none">
                {formatRunStatusLabel(lastRun.status)}
              </Badge>
              {lastRun.complianceVerdict ? (
                <Badge variant={statusVariant(lastRun.complianceVerdict)} className="border-none">
                  Aturan: {formatVerdictLabel(lastRun.complianceVerdict)}
                </Badge>
              ) : null}
            </div>
            <p className="text-sm leading-relaxed font-medium text-foreground">{lastRun.goal}</p>
            <div className="flex flex-wrap gap-2 pt-1">
              <Link
                href={`/runs/${lastRun.runId}`}
                className="inline-flex h-8.5 items-center gap-1.5 rounded-full bg-foreground px-4 text-xs font-medium text-surface shadow-xs transition-opacity hover:opacity-90"
              >
                Buka Asisten Belanja
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
              <Link
                href={`/audit/${lastRun.runId}`}
                className="inline-flex h-8.5 items-center gap-1.5 rounded-full bg-grouped px-4 text-xs font-medium text-foreground transition-colors hover:bg-foreground/[0.08]"
              >
                Lihat Riwayat
              </Link>
            </div>
          </div>
        ) : (
          <p className="mt-3.5 text-sm text-muted-foreground">
            Belum ada aktivitas asisten di periode ini. Tulis perintah di atas atau lihat simulasi
            belanja.
          </p>
        )}
      </div>
    </section>
  );
}
