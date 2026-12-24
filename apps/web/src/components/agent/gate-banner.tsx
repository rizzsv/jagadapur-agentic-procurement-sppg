'use client';

import { formatShortHash, formatWib, type AgentEvent, type UserRole } from '@dapurjaga/shared';
import { ArrowRight, Clock, Fingerprint, ShieldAlert } from 'lucide-react';
import Link from 'next/link';

import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ROLE_LABELS } from '@/lib/auth';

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
      title: `Selesai (${String(event.toolCallCount)} panggilan tool)`,
      body: event.summary,
    };
  }
  if (event.event === 'run.failed') {
    return { kind: 'fail', title: `Gagal (${event.errorCode})`, body: event.errorMessage };
  }
  if (event.event === 'run.stopped') {
    return {
      kind: 'warn',
      title: `Dihentikan (${String(event.toolCallCount)} panggilan tool)`,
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
    <Card className="border-warn/40 bg-warn-surface/60">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-5 w-5 text-warn" aria-hidden="true" />
            <CardTitle className="text-base">Agen Berhenti di Gerbang {gate.gate}</CardTitle>
          </div>
          <Badge variant={gate.decided ? 'pass' : 'warn'}>
            {gate.decided ? gate.decided.status : 'Menunggu Persetujuan'}
          </Badge>
        </div>
        <CardDescription className="text-foreground/90">{gate.summary}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5 font-mono">
            <Fingerprint className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            Hash: {formatShortHash(gate.payloadHash)}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            Kedaluwarsa: <span className="tabular">{formatWib(gate.expiresAt)}</span>
          </span>
          <span>Penyetuju: {gate.requiredRoles.map((r) => ROLE_LABELS[r]).join(' + ')}</span>
        </div>

        {gate.decided ? (
          <p className="rounded-lg border border-border bg-surface px-3 py-2 text-xs text-foreground">
            Keputusan: <strong>{gate.decided.decision}</strong> oleh{' '}
            {ROLE_LABELS[gate.decided.decidedByRole]}
            {gate.decided.reason ? ` — "${gate.decided.reason}"` : ''}
          </p>
        ) : (
          <div className="flex flex-wrap gap-2 pt-1">
            <Link
              href={isDemo ? '/approvals' : `/approvals/${gate.approvalId}`}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-xs font-medium text-primary-foreground hover:bg-primary/90"
            >
              Buka Kartu Persetujuan {gate.gate}
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function TerminalNoteBanner({ note }: { readonly note: TerminalNote }) {
  const tone =
    note.kind === 'pass'
      ? 'border-pass/30 bg-pass-surface text-pass'
      : note.kind === 'fail'
        ? 'border-fail/30 bg-fail-surface text-fail'
        : 'border-warn/30 bg-warn-surface text-warn';

  return (
    <div className={`rounded-xl border px-4 py-3.5 text-sm ${tone}`}>
      <p className="font-semibold">{note.title}</p>
      <p className="mt-1 text-foreground/90">{note.body}</p>
    </div>
  );
}
