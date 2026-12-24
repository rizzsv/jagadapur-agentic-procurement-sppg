'use client';

import { formatShortHash, formatWib, type AgentEvent, type UserRole } from '@dapurjaga/shared';
import { ArrowRight, Clock, Fingerprint, ShieldAlert } from 'lucide-react';
import Link from 'next/link';

import { formatGateTitle } from '@/components/agent/tool-labels';
import { Badge } from '@/components/ui/badge';
import { ROLE_LABELS } from '@/lib/auth';
import { formatApprovalStatusLabel } from '@/lib/labels';

export interface GateBannerData {
  readonly approvalId: string;
  readonly gate: string;
  readonly summary: string;
  readonly payloadHash: string;
  readonly expiresAt: string;
  readonly requiredRoles: readonly UserRole[];
  readonly decided?: {
    readonly status: string;
    readonly decision: string;
    readonly decidedByRole: UserRole;
    readonly reason: string | null;
  };
}

export interface TerminalNote {
  readonly kind: 'pass' | 'warn' | 'fail';
  readonly title: string;
  readonly body: string;
}

export function reduceGateBanner(
  current: GateBannerData | null,
  event: AgentEvent,
): GateBannerData | null {
  if (event.event === 'approval.requested') {
    return {
      approvalId: event.approvalId,
      gate: event.gate,
      summary: event.summary,
      payloadHash: event.payloadHash,
      expiresAt: event.expiresAt,
      requiredRoles: event.requiredRoles,
    };
  }
  if (event.event === 'approval.decided' && current) {
    return {
      ...current,
      decided: {
        status: event.status,
        decision: event.decision,
        decidedByRole: event.decidedByRole,
        reason: event.reason,
      },
    };
  }
  return current;
}

export function toTerminalNote(event: AgentEvent): TerminalNote | null {
  if (event.event === 'run.completed') {
    return {
      kind: 'pass',
      title: `Belanja selesai diproses (${String(event.toolCallCount)} langkah)`,
      body: event.summary,
    };
  }
  if (event.event === 'run.failed') {
    return {
      kind: 'fail',
      title: `Proses terhenti (${event.errorCode})`,
      body: event.errorMessage,
    };
  }
  if (event.event === 'run.stopped') {
    return {
      kind: 'warn',
      title: `Proses dihentikan (${String(event.toolCallCount)} langkah)`,
      body: event.reason,
    };
  }
  return null;
}

export function GateBanner({
  gate,
  isDemo,
}: {
  readonly gate: GateBannerData;
  readonly isDemo: boolean;
}) {
  return (
    <section
      aria-label="Persetujuan diperlukan"
      className="space-y-3.5 rounded-2xl border border-warn/30 bg-warn-surface/50 p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <ShieldAlert className="h-5 w-5 shrink-0 text-warn" aria-hidden="true" />
          <div>
            <p className="text-xs font-medium text-warn">Asisten berhenti menunggu persetujuan</p>
            <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-foreground">
              {formatGateTitle(gate.gate)}
            </h2>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <Badge variant="neutral" className="border-none px-2 py-0.5 font-mono text-[11px]">
            {gate.gate}
          </Badge>
          <Badge
            variant={gate.decided ? 'pass' : 'warn'}
            className="border-none px-2.5 py-0.5 text-xs"
          >
            {gate.decided ? formatApprovalStatusLabel(gate.decided.status) : 'Menunggu'}
          </Badge>
        </div>
      </div>

      <p className="text-sm leading-relaxed text-foreground/90">{gate.summary}</p>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-muted-foreground">
        <span>Penyetuju: {gate.requiredRoles.map((r) => ROLE_LABELS[r]).join(' & ')}</span>
        <span className="inline-flex items-center gap-1">
          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
          Berlaku hingga <span className="tabular">{formatWib(gate.expiresAt)}</span>
        </span>
        <span className="inline-flex items-center gap-1 font-mono text-[11px] text-subtle">
          <Fingerprint className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          {formatShortHash(gate.payloadHash)}
        </span>
      </div>

      {gate.decided ? (
        <p className="rounded-xl border border-border bg-surface px-3.5 py-2.5 text-xs text-foreground">
          Keputusan:{' '}
          <strong>{gate.decided.decision === 'APPROVE' ? 'Disetujui' : 'Ditolak'}</strong> oleh{' '}
          {ROLE_LABELS[gate.decided.decidedByRole]}
          {gate.decided.reason ? ` — "${gate.decided.reason}"` : ''}
        </p>
      ) : (
        <div className="pt-0.5">
          <Link
            href={isDemo ? '/approvals' : `/approvals/${gate.approvalId}`}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Tinjau &amp; Setujui
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      )}
    </section>
  );
}

export function TerminalNoteBanner({ note }: { readonly note: TerminalNote }) {
  const tone =
    note.kind === 'pass'
      ? 'border-pass/25 bg-pass-surface/60 text-pass'
      : note.kind === 'fail'
        ? 'border-fail/25 bg-fail-surface/60 text-fail'
        : 'border-warn/25 bg-warn-surface/60 text-warn';

  return (
    <div className={`rounded-2xl border px-4 py-3.5 text-sm ${tone}`}>
      <p className="font-semibold">{note.title}</p>
      <p className="mt-1 text-[13.5px] leading-relaxed text-foreground/90">{note.body}</p>
    </div>
  );
}
