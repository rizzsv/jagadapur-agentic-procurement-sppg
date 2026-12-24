'use client';

import type { AgentPlan } from '@dapurjaga/shared';
import { ArrowRight, ChevronDown, Loader2, RotateCcw } from 'lucide-react';
import Link from 'next/link';

import { formatToolLabel } from '@/components/agent/tool-labels';
import { Button } from '@/components/ui/button';
import { SSE_BACKOFF_MS, SseHttpError } from '@/lib/sse';

export function formatRunStreamError(err: unknown, isDemo: boolean): string {
  const hint =
    isDemo && err instanceof SseHttpError && err.status === 404
      ? ' Pastikan layanan demo sedang aktif.'
      : '';
  return err instanceof Error ? `${err.message}.${hint}` : 'Gagal membuka pembaruan langsung.';
}

export function RunErrorAlert({ message }: { readonly message: string }) {
  return (
    <div
      role="alert"
      className="rounded-2xl border border-fail/25 bg-fail-surface px-4 py-3 text-sm text-fail"
    >
      {message}
    </div>
  );
}

export type StreamStatus =
  | { readonly kind: 'connecting' | 'streaming' | 'polling' | 'waiting_gate' | 'closed' | 'error' }
  | { readonly kind: 'reconnecting'; readonly attempt: number };

const STREAM_LABELS: Readonly<
  Record<
    Exclude<StreamStatus['kind'], 'reconnecting'>,
    { readonly dot: string; readonly label: string }
  >
> = {
  streaming: { dot: 'bg-pass', label: 'Aktif' },
  waiting_gate: { dot: 'bg-warn', label: 'Menunggu persetujuan' },
  polling: { dot: 'bg-warn', label: 'Memuat pembaruan berkala' },
  error: { dot: 'bg-fail', label: 'Koneksi terputus' },
  closed: { dot: 'bg-subtle', label: 'Selesai' },
  connecting: { dot: 'bg-subtle', label: 'Menghubungkan…' },
};

export function RunLoginPrompt() {
  return (
    <div className="rounded-2xl border border-border bg-surface p-6">
      <h1 className="text-lg font-semibold tracking-[-0.02em] text-foreground">
        Masuk untuk Membuka Asisten Belanja
      </h1>
      <p className="mt-1.5 max-w-lg text-sm leading-relaxed text-muted-foreground">
        Pilih akun demo untuk memantau proses belanja langsung, atau lihat simulasi tanpa masuk.
      </p>
      <div className="mt-5 flex flex-wrap gap-2.5">
        <Link
          href="/login"
          className="inline-flex h-9 items-center gap-2 rounded-full bg-primary px-4 text-[13px] font-semibold text-primary-foreground hover:bg-primary/90"
        >
          Masuk Demo
        </Link>
        <Link
          href="/runs/demo"
          className="inline-flex h-9 items-center gap-2 rounded-full border border-border bg-surface px-4 text-[13px] font-medium text-foreground hover:bg-grouped"
        >
          Lihat Simulasi Belanja
        </Link>
      </div>
    </div>
  );
}

export interface RunHeaderProps {
  readonly runId: string;
  readonly isDemo: boolean;
  readonly goal: string | null;
  readonly promptVersion: string | null;
  readonly streamStatus: StreamStatus;
  readonly onReplay: () => void;
}

export function RunHeader(props: RunHeaderProps) {
  const { runId, isDemo, goal, promptVersion, streamStatus, onReplay } = props;
  const status =
    streamStatus.kind === 'reconnecting'
      ? {
          dot: 'bg-warn',
          label: `Menyambung ulang (${String(streamStatus.attempt)}/${String(SSE_BACKOFF_MS.length)})…`,
        }
      : STREAM_LABELS[streamStatus.kind];

  return (
    <header className="space-y-4 border-b border-border pb-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div className="space-y-2">
          <div className="inline-flex items-center gap-2 rounded-full bg-grouped px-3 py-1 text-xs font-medium text-foreground">
            <span className={`h-2 w-2 rounded-full ${status.dot}`} aria-hidden="true" />
            <span>{status.label}</span>
          </div>
          <h1 className="text-[26px] leading-tight font-semibold tracking-[-0.025em] text-foreground">
            {isDemo ? 'Simulasi Asisten Belanja' : 'Asisten Belanja'}
          </h1>
          <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">
            {goal ??
              'Menyusun rencana belanja, memeriksa harga dan aturan, lalu menunggu persetujuan.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="md" onClick={onReplay}>
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Putar Ulang
          </Button>
          <Link
            href={isDemo ? '/audit/latest' : `/audit/${runId}`}
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border bg-surface px-4 text-[13px] font-medium text-foreground hover:bg-grouped"
          >
            Riwayat
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      </div>

      <details className="group text-xs text-muted-foreground">
        <summary className="inline-flex cursor-pointer list-none items-center gap-1 font-medium text-subtle hover:text-foreground">
          <span>Detail teknis</span>
          <ChevronDown
            className="h-3.5 w-3.5 transition-transform group-open:rotate-180"
            aria-hidden="true"
          />
        </summary>
        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 rounded-xl bg-grouped/80 px-3.5 py-2.5 font-mono text-[11px] text-muted-foreground">
          <span>ID: {runId}</span>
          <span>Prompt: {promptVersion ?? '—'}</span>
          <span>Mode: {isDemo ? 'Simulasi SSE' : 'Aliran SSE Langsung'}</span>
          <span>Status: {streamStatus.kind}</span>
        </div>
      </details>
    </header>
  );
}

export function PlanList({
  plan,
  stopped = false,
}: {
  readonly plan: AgentPlan | null;
  readonly stopped?: boolean;
}) {
  return (
    <section aria-labelledby="plan-heading" className="space-y-3 lg:col-span-4">
      <div>
        <h2 id="plan-heading" className="text-[15px] font-semibold tracking-[-0.015em]">
          Rencana Kerja
        </h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Urutan langkah yang disiapkan asisten sebelum memulai.
        </p>
      </div>
      {plan ? (
        <ol className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
          {plan.steps.map((step, index) => (
            <li key={step.id} className="flex items-start gap-3 px-4 py-3">
              <span className="tabular mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-grouped text-[11px] font-semibold text-muted-foreground">
                {index + 1}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[13px] leading-snug font-medium text-foreground">
                  {step.tujuan}
                </p>
                <p className="mt-0.5 text-[11.5px] text-subtle">
                  {step.tool ? formatToolLabel(step.tool) : 'Evaluasi internal'}
                </p>
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <div className="flex items-center gap-2 rounded-2xl border border-dashed border-border px-4 py-5 text-xs text-muted-foreground">
          {stopped ? (
            'Rencana kerja belum sempat disusun sebelum proses berhenti.'
          ) : (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" aria-hidden="true" />
              Menyiapkan rencana kerja…
            </>
          )}
        </div>
      )}
    </section>
  );
}
