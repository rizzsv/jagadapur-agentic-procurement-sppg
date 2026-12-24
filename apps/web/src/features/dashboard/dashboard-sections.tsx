import { formatWib, type ApprovalSummaryView, type DashboardLastRun } from '@dapurjaga/shared';
import { ArrowRight, Bot, ChevronRight } from 'lucide-react';
import Link from 'next/link';

import { Badge } from '@/components/ui/badge';
import { formatRunStatusLabel, formatVerdictLabel } from '@/lib/labels';

const STATE_STRIP = ['Rencana', 'Panggil Tool', 'Cek R1–R10', 'Gerbang G1', 'Selesai'] as const;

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
    return idx === 3 ? 'bg-warn-surface text-warn' : 'bg-surface text-muted-foreground';
  }
  if (status === 'RUNNING') {
    if (idx < 2) return 'bg-pass-surface text-pass';
    return idx === 2 ? 'bg-warn-surface text-warn' : 'bg-surface text-muted-foreground';
  }
  if (status === 'FAILED' && idx === 0) return 'bg-fail-surface text-fail';
  return 'bg-surface text-muted-foreground';
}

export function DashboardUnauthenticatedState() {
  return (
    <div className="rounded-3xl bg-grouped p-8 text-center">
      <p className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
        Dapur SPPG · Demo Interaktif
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

export function PendingApprovalsSection({
  approvals,
}: {
  readonly approvals: readonly ApprovalSummaryView[];
}) {
  return (
    <section aria-label="Menunggu persetujuan manusia" className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-foreground">
          Menunggu Persetujuan Manusia
        </h2>
        <Link href="/approvals" className="text-xs font-semibold text-primary hover:underline">
          Lihat semua ({approvals.length})
        </Link>
      </div>
      {approvals.length === 0 ? (
        <p className="rounded-2xl bg-grouped p-4 text-sm text-muted-foreground">
          Semua gerbang bersih — belum ada pengajuan yang tertahan.
        </p>
      ) : (
        <div className="border-t border-border">
          {approvals.slice(0, 4).map((item) => (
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
                  <p className="truncate text-sm font-medium text-foreground">{item.summary}</p>
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Berlaku s.d. <span className="tabular">{formatWib(item.expiresAt)}</span>
                </p>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}

export function LastRunSection({ lastRun }: { readonly lastRun: DashboardLastRun | null }) {
  return (
    <section aria-label="Eksekusi agen terakhir" className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-foreground">
          Eksekusi Agen Terakhir
        </h2>
        <Link
          href="/runs/demo"
          className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
        >
          <Bot className="h-3.5 w-3.5" aria-hidden="true" />
          Putar Rekaman SSE
        </Link>
      </div>
      <div className="rounded-2xl bg-grouped p-5">
        <div className="flex flex-wrap items-center gap-1.5">
          {STATE_STRIP.map((step, idx) => (
            <span
              key={step}
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${progressPillClass(lastRun?.status, idx)}`}
            >
              {step}
            </span>
          ))}
        </div>
        {lastRun ? (
          <div className="mt-4 space-y-2.5">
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
            <p className="text-sm font-medium text-foreground">{lastRun.goal}</p>
            <div className="flex flex-wrap gap-2 pt-1">
              <Link
                href={`/runs/${lastRun.runId}`}
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-foreground px-3.5 text-xs font-semibold text-surface"
              >
                Buka Panel Langkah
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
              <Link
                href={`/audit/${lastRun.runId}`}
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-surface px-3.5 text-xs font-semibold text-foreground shadow-xs"
              >
                Replay Audit
              </Link>
            </div>
          </div>
        ) : (
          <p className="mt-3 text-sm text-muted-foreground">
            Belum ada run agen di periode ini. Klik <strong>Siapkan Belanja Besok</strong> atau
            putar rekaman SSE contoh.
          </p>
        )}
      </div>
    </section>
  );
}
