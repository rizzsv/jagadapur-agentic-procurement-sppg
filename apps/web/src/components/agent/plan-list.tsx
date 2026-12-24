'use client';

import type { AgentPlan } from '@dapurjaga/shared';
import { ArrowRight, ListChecks, Loader2, Play } from 'lucide-react';
import Link from 'next/link';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { SSE_BACKOFF_MS, SseHttpError } from '@/lib/sse';

export function formatRunStreamError(err: unknown, isDemo: boolean): string {
  const hint =
    isDemo && err instanceof SseHttpError && err.status === 404
      ? ' Pastikan API jalan dengan DEMO_ENDPOINTS=true.'
      : '';
  return err instanceof Error ? `${err.message}.${hint}` : 'Gagal membuka stream SSE.';
}

export function RunErrorAlert({ message }: { readonly message: string }) {
  return (
    <div
      role="alert"
      className="rounded-xl border border-fail/30 bg-fail-surface px-4 py-3 text-sm text-fail"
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
    { readonly variant: 'pass' | 'warn' | 'fail' | 'neutral'; readonly label: string }
  >
> = {
  streaming: { variant: 'pass', label: 'SSE Aktif' },
  waiting_gate: { variant: 'warn', label: 'Menunggu Persetujuan Manusia' },
  polling: { variant: 'warn', label: 'Polling 2 detik (fallback)' },
  error: { variant: 'fail', label: 'Koneksi Terputus' },
  closed: { variant: 'neutral', label: 'Selesai' },
  connecting: { variant: 'neutral', label: 'Menghubungkan...' },
};

export function RunLoginPrompt() {
  return (
    <Card className="bg-surface">
      <CardHeader>
        <CardTitle>Login Diperlukan untuk Melihat Run Ini</CardTitle>
        <CardDescription>
          Stream agen terautentikasi menggunakan header Bearer JWT. Masuk dengan peran demo dulu,
          atau buka rekaman contoh tanpa login.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap gap-3">
        <Link
          href="/login"
          className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
        >
          Masuk Demo
        </Link>
        <Link
          href="/runs/demo"
          className="inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-surface px-4 text-sm font-medium text-foreground hover:bg-muted"
        >
          Buka Rekaman Contoh (SSE)
        </Link>
      </CardContent>
    </Card>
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

export function RunHeader({
  runId,
  isDemo,
  goal,
  promptVersion,
  streamStatus,
  onReplay,
}: RunHeaderProps) {
  const badge =
    streamStatus.kind === 'reconnecting'
      ? {
          variant: 'warn' as const,
          label: `Menyambung ulang (${String(streamStatus.attempt)}/${String(SSE_BACKOFF_MS.length)})...`,
        }
      : STREAM_LABELS[streamStatus.kind];

  return (
    <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={badge.variant}>{badge.label}</Badge>
          {promptVersion ? (
            <Badge variant="neutral" className="text-xs">
              Prompt {promptVersion}
            </Badge>
          ) : null}
        </div>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-foreground">
          {isDemo ? 'Rekaman Alur Agen (Golden SSE)' : 'Panel Eksekusi Agen'}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {goal ??
            'Menampilkan rencana langkah sebelum eksekusi, setiap pemanggilan tool, dan titik berhenti gerbang manusia.'}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="md" onClick={onReplay}>
          <Play className="h-4 w-4" aria-hidden="true" />
          Putar Ulang Stream
        </Button>
        <Link
          href={isDemo ? '/audit/latest' : `/audit/${runId}`}
          className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-border bg-surface px-4 text-sm font-medium text-foreground hover:bg-muted"
        >
          Lihat Jejak Audit
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      </div>
    </div>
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
    <Card className="bg-surface lg:col-span-5">
      <CardHeader>
        <div className="flex items-center gap-2">
          <ListChecks className="h-4 w-4 text-primary" aria-hidden="true" />
          <CardTitle className="text-base">Rencana Langkah Agen</CardTitle>
        </div>
        <CardDescription>
          Diterbitkan sebelum tool pertama berjalan (task decomposition).
        </CardDescription>
      </CardHeader>
      <CardContent>
        {plan ? (
          <ol className="space-y-2.5">
            {plan.steps.map((step, index) => (
              <li
                key={step.id}
                className="flex items-start gap-3 rounded-xl border border-border bg-muted/35 p-3"
              >
                <span className="tabular flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary-surface text-xs font-semibold text-primary">
                  {index + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-foreground">{step.tujuan}</p>
                  <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                    {step.tool ?? 'evaluasi internal'}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        ) : stopped ? (
          <div className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">
            Rencana langkah belum sempat diterbitkan sebelum eksekusi berhenti.
          </div>
        ) : (
          <div className="flex items-center gap-2 rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />
            Menunggu rencana langkah dari agen...
          </div>
        )}
      </CardContent>
    </Card>
  );
}
