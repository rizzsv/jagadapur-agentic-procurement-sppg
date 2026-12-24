'use client';

import type { AgentEvent, AgentRunDetail } from '@dapurjaga/shared';
import { AlertTriangle, CheckCircle2, Loader2, Lock, XCircle } from 'lucide-react';

import {
  classifyComplianceSummary,
  type ComplianceLevel,
} from '@/components/agent/compliance-status';
import { formatToolLabel } from '@/components/agent/tool-labels';
import { Badge } from '@/components/ui/badge';

export const EXTERNAL_APPROVAL_TOOLS: ReadonlySet<string> = new Set([
  'request_quotes',
  'send_purchase_orders',
  'propose_return',
  'schedule_payment',
]);

export interface TimelineStep {
  readonly sequence: number;
  readonly toolName: string;
  readonly status: 'running' | 'ok' | 'error';
  readonly summary: string;
  readonly durationMs: number | null;
  readonly errorCode: string | null;
  readonly at: string;
}

const COMPLIANCE_STYLE: Readonly<
  Record<ComplianceLevel, { readonly surface: string; readonly label: string }>
> = {
  pass: { surface: 'border-pass/25 bg-pass-surface/45', label: 'Lolos aturan' },
  warn: { surface: 'border-warn/30 bg-warn-surface/55', label: 'Perlu pengecualian' },
  fail: { surface: 'border-fail/30 bg-fail-surface/55', label: 'Diblokir aturan' },
};

export function reduceTimelineSteps(
  steps: readonly TimelineStep[],
  event: AgentEvent,
): readonly TimelineStep[] {
  if (event.event === 'step.started') {
    if (steps.some((s) => s.sequence === event.sequence)) return steps;
    return [
      ...steps,
      {
        sequence: event.sequence,
        toolName: event.toolName,
        status: 'running',
        summary: 'Sedang memproses langkah ini…',
        durationMs: null,
        errorCode: null,
        at: event.at,
      },
    ];
  }
  if (event.event === 'step.completed') {
    const next: TimelineStep = {
      sequence: event.sequence,
      toolName: event.toolName,
      status: event.ok ? 'ok' : 'error',
      summary: event.summary,
      durationMs: event.durationMs,
      errorCode: event.errorCode,
      at: event.at,
    };
    return steps.some((s) => s.sequence === event.sequence)
      ? steps.map((s) => (s.sequence === event.sequence ? next : s))
      : [...steps, next];
  }
  return steps;
}

export function stepsFromRunDetail(detail: AgentRunDetail): readonly TimelineStep[] {
  return detail.steps
    .filter((s) => s.toolName !== null)
    .map((s) => ({
      sequence: s.sequence,
      toolName: s.toolName ?? s.type,
      status: s.ok ? 'ok' : 'error',
      summary: s.summary,
      durationMs: s.durationMs,
      errorCode: s.errorCode,
      at: s.at,
    }));
}

function StepDot({
  status,
  level,
}: {
  readonly status: TimelineStep['status'];
  readonly level: ComplianceLevel | null;
}) {
  if (status === 'running')
    return <Loader2 className="h-4 w-4 animate-spin text-warn" aria-hidden="true" />;
  if (level === 'fail' || status === 'error')
    return <XCircle className="h-4 w-4 text-fail" aria-hidden="true" />;
  if (level === 'warn') return <AlertTriangle className="h-4 w-4 text-warn" aria-hidden="true" />;
  return <CheckCircle2 className="h-4 w-4 text-pass" aria-hidden="true" />;
}

function ToolCallRow({ step }: { readonly step: TimelineStep }) {
  const level =
    step.toolName === 'check_compliance' && step.status !== 'running'
      ? classifyComplianceSummary(step.status === 'ok', step.summary)
      : null;
  const cardTone = level ? COMPLIANCE_STYLE[level].surface : 'border-border bg-surface';

  return (
    <li className="relative pl-7">
      <span className="absolute top-3.5 left-0 flex h-5 w-5 -translate-x-1/2 items-center justify-center rounded-full bg-background">
        <StepDot status={step.status} level={level} />
      </span>
      <div className={`rounded-2xl border px-4 py-3.5 transition-colors ${cardTone}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold tracking-[-0.01em] text-foreground">
              {formatToolLabel(step.toolName)}
            </span>
            {EXTERNAL_APPROVAL_TOOLS.has(step.toolName) ? (
              <Badge variant="warn" className="gap-1 border-none px-2 py-0.5 text-[11px]">
                <Lock className="h-3 w-3" aria-hidden="true" />
                Butuh persetujuan
              </Badge>
            ) : null}
            {level ? (
              <Badge variant={level} className="border-none px-2 py-0.5 text-[11px]">
                {COMPLIANCE_STYLE[level].label}
              </Badge>
            ) : null}
          </div>
          {step.errorCode ? (
            <Badge variant="fail" className="border-none px-2 py-0.5 text-[11px]">
              {step.errorCode}
            </Badge>
          ) : null}
        </div>
        <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted-foreground">{step.summary}</p>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 font-mono text-[11px] text-subtle">
          <span>
            #{step.sequence} · {step.toolName}
          </span>
          {step.durationMs !== null && step.durationMs > 0 ? (
            <span className="tabular">{step.durationMs} ms</span>
          ) : null}
        </div>
      </div>
    </li>
  );
}

export function ToolCallList({ steps }: { readonly steps: readonly TimelineStep[] }) {
  const complianceLevels = steps
    .filter((s) => s.toolName === 'check_compliance' && s.status !== 'running')
    .map((s) => classifyComplianceSummary(s.status === 'ok', s.summary));
  const recovered =
    complianceLevels.at(-1) === 'pass' &&
    complianceLevels.slice(0, -1).some((level) => level === 'fail' || level === 'warn');

  return (
    <section aria-labelledby="progress-heading" className="space-y-3 lg:col-span-8">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 id="progress-heading" className="text-[15px] font-semibold tracking-[-0.015em]">
            Progres Belanja
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Setiap pengecekan harga, aturan belanja, dan pengajuan tercatat berurutan.
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {recovered ? (
            <Badge variant="pass" className="border-none px-2.5 py-0.5 text-[11px]">
              Berhasil menyesuaikan aturan
            </Badge>
          ) : null}
          <Badge variant="neutral" className="tabular border-none px-2.5 py-0.5 text-xs">
            {steps.length} langkah
          </Badge>
        </div>
      </div>
      {steps.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border px-5 py-8 text-center text-sm text-muted-foreground">
          Belum ada langkah yang dijalankan.
        </div>
      ) : (
        <ol className="relative ml-2.5 space-y-3.5 border-l border-border py-1">
          {steps.map((step) => (
            <ToolCallRow key={step.sequence} step={step} />
          ))}
        </ol>
      )}
    </section>
  );
}
