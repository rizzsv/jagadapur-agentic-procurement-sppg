'use client';

import type { AgentEvent, AgentRunDetail } from '@dapurjaga/shared';
import { AlertTriangle, Bot, CheckCircle2, Loader2, Lock, Wrench, XCircle } from 'lucide-react';

import {
  classifyComplianceSummary,
  COMPLIANCE_META,
  type ComplianceLevel,
} from '@/components/agent/compliance-status';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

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
        summary: 'Sedang memanggil tool...',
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

function StepIcon({
  status,
  complianceLevel,
}: {
  readonly status: TimelineStep['status'];
  readonly complianceLevel: ComplianceLevel | null;
}) {
  if (status === 'running') {
    return <Loader2 className="h-4 w-4 animate-spin text-warn" aria-hidden="true" />;
  }
  if (complianceLevel === 'fail' || status === 'error') {
    return <XCircle className="h-4 w-4 text-fail" aria-hidden="true" />;
  }
  if (complianceLevel === 'warn') {
    return <AlertTriangle className="h-4 w-4 text-warn" aria-hidden="true" />;
  }
  return <CheckCircle2 className="h-4 w-4 text-pass" aria-hidden="true" />;
}

function ToolCallRow({ step }: { readonly step: TimelineStep }) {
  const complianceLevel =
    step.toolName === 'check_compliance' && step.status !== 'running'
      ? classifyComplianceSummary(step.status === 'ok', step.summary)
      : null;
  const tone = complianceLevel
    ? COMPLIANCE_META[complianceLevel].tone
    : 'border-border bg-surface hover:bg-muted/30';

  return (
    <li className={`rounded-xl border p-3.5 transition-colors ${tone}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <StepIcon status={step.status} complianceLevel={complianceLevel} />
          <span className="font-mono text-xs font-semibold text-foreground">
            #{step.sequence} · {step.toolName}
          </span>
          {EXTERNAL_APPROVAL_TOOLS.has(step.toolName) ? (
            <Badge variant="warn" className="gap-1 px-2 py-0.5 text-[11px]">
              <Lock className="h-3 w-3" aria-hidden="true" />
              Butuh persetujuan
            </Badge>
          ) : null}
          {complianceLevel ? (
            <Badge variant={complianceLevel} className="border-none px-2 py-0.5 text-[11px]">
              {COMPLIANCE_META[complianceLevel].label}
            </Badge>
          ) : null}
        </div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {step.durationMs !== null && step.durationMs > 0 ? (
            <span className="tabular">{step.durationMs} ms</span>
          ) : null}
          {step.errorCode ? (
            <Badge variant="fail" className="px-2 py-0.5 text-[11px]">
              {step.errorCode}
            </Badge>
          ) : null}
        </div>
      </div>
      <p className="mt-1.5 text-sm text-muted-foreground">{step.summary}</p>
    </li>
  );
}

export function ToolCallList({ steps }: { readonly steps: readonly TimelineStep[] }) {
  const complianceLevels = steps
    .filter((s) => s.toolName === 'check_compliance' && s.status !== 'running')
    .map((s) => classifyComplianceSummary(s.status === 'ok', s.summary));
  const latestCompliance = complianceLevels.at(-1);
  const selfRecoveredCompliance =
    latestCompliance === 'pass' &&
    complianceLevels.slice(0, -1).some((level) => level === 'fail' || level === 'warn');

  return (
    <Card className="bg-surface lg:col-span-7">
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Wrench className="h-4 w-4 text-primary" aria-hidden="true" />
            <CardTitle className="text-base">Timeline Pemanggilan Tool</CardTitle>
          </div>
          <div className="flex items-center gap-1.5">
            {selfRecoveredCompliance ? (
              <Badge variant="pass" className="border-none px-2.5 py-0.5 text-[11px]">
                Pemulihan Aturan: Merah → Hijau
              </Badge>
            ) : null}
            <Badge variant="neutral" className="tabular text-xs">
              {steps.length} langkah
            </Badge>
          </div>
        </div>
        <CardDescription>
          Setiap aksi baca, perhitungan aturan R1–R10, dan pengajuan gerbang tercatat berurutan.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {steps.length === 0 ? (
          <div className="flex items-center gap-2 rounded-xl border border-dashed border-border p-5 text-sm text-muted-foreground">
            <Bot className="h-4 w-4 text-primary" aria-hidden="true" />
            Belum ada langkah tool yang diterima.
          </div>
        ) : (
          <ol className="space-y-2.5">
            {steps.map((step) => (
              <ToolCallRow key={step.sequence} step={step} />
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}
