import {
  formatShortHash,
  formatWib,
  type AgentStepDetail,
  type AuditEventView,
  type AuditVerification,
  type UserRole,
} from '@dapurjaga/shared';
import { CheckCircle2, ChevronDown, ShieldAlert, ShieldCheck, XCircle } from 'lucide-react';
import type * as React from 'react';

import { formatAuditActionLabel, formatToolLabel } from '@/components/agent/tool-labels';
import { ROLE_LABELS } from '@/lib/auth';

const ACTOR_FALLBACK: Readonly<Record<string, string>> = {
  AGENT: 'Asisten Belanja',
  SYSTEM: 'Sistem',
  USER: 'Pengguna',
};

function formatActorLabel(actorRole: string | null, actorType: string): string {
  if (actorRole && actorRole in ROLE_LABELS) return ROLE_LABELS[actorRole as UserRole];
  return ACTOR_FALLBACK[actorType] ?? actorRole ?? actorType;
}

function TechDetails({ children }: { readonly children: React.ReactNode }) {
  return (
    <details className="group text-xs">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-[11.5px] font-medium text-subtle hover:text-foreground">
        <span>Lihat detail teknis</span>
        <ChevronDown
          className="h-3.5 w-3.5 transition-transform group-open:rotate-180"
          aria-hidden="true"
        />
      </summary>
      <div className="mt-2 space-y-1.5 rounded-xl bg-grouped/80 p-3 font-mono text-[11px] text-muted-foreground">
        {children}
      </div>
    </details>
  );
}

export function AuditVerificationBanner({
  verification,
}: {
  readonly verification: AuditVerification;
}) {
  const tone = verification.valid
    ? 'border-pass/25 bg-pass-surface/45'
    : 'border-fail/30 bg-fail-surface/60';
  return (
    <section aria-label="Status verifikasi catatan" className={`rounded-2xl border p-5 ${tone}`}>
      <div className="flex items-start gap-3">
        {verification.valid ? (
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-pass" aria-hidden="true" />
        ) : (
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-fail" aria-hidden="true" />
        )}
        <div className="min-w-0 flex-1 space-y-2">
          <p className="text-sm font-semibold text-foreground">
            {verification.valid
              ? 'Catatan aktivitas utuh & terverifikasi'
              : `Ketidaksesuaian pada catatan #${String(verification.brokenAtSeq ?? '?')}`}
          </p>
          <p className="text-xs text-muted-foreground">
            {verification.valid
              ? `${String(verification.eventCount)} catatan diperiksa ulang tanpa perubahan.`
              : (verification.reason ?? 'Perbedaan tanda verifikasi terdeteksi pada catatan.')}
          </p>
          <TechDetails>
            <p>
              Urutan terakhir: #{verification.lastSeq}
              {verification.lastHash ? ` · SHA-256: ${formatShortHash(verification.lastHash)}` : ''}
            </p>
          </TechDetails>
        </div>
      </div>
    </section>
  );
}

export function AuditReplayPanels({
  steps,
  events,
}: {
  readonly steps: readonly AgentStepDetail[];
  readonly events: readonly AuditEventView[];
}) {
  return (
    <div className="grid gap-8 lg:grid-cols-12">
      <section aria-labelledby="audit-steps-heading" className="space-y-3 lg:col-span-6">
        <h2 id="audit-steps-heading" className="text-[15px] font-semibold tracking-[-0.015em]">
          Langkah Asisten ({steps.length})
        </h2>
        {steps.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border px-5 py-8 text-center text-sm text-muted-foreground">
            Belum ada langkah asisten pada riwayat ini.
          </div>
        ) : (
          <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
            {steps.map((step) => (
              <div key={step.sequence} className="space-y-2 px-4 py-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    {step.ok ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-pass" aria-hidden="true" />
                    ) : (
                      <XCircle className="h-4 w-4 shrink-0 text-fail" aria-hidden="true" />
                    )}
                    <span className="truncate text-sm font-medium text-foreground">
                      {formatToolLabel(step.toolName ?? step.type)}
                    </span>
                  </div>
                  <span className="tabular shrink-0 text-[11.5px] text-subtle">
                    {formatWib(step.at)}
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">{step.summary}</p>
                <TechDetails>
                  <p>
                    #{step.sequence} · {step.toolName ?? step.type}
                    {step.durationMs !== null && step.durationMs > 0
                      ? ` · ${String(step.durationMs)} ms`
                      : ''}
                    {step.model ? ` · ${step.model}` : ''}
                  </p>
                  {step.args !== null && step.args !== undefined ? (
                    <pre className="overflow-x-auto rounded-lg bg-surface p-2 text-[11px] text-foreground">
                      {JSON.stringify(step.args, null, 2)}
                    </pre>
                  ) : null}
                </TechDetails>
              </div>
            ))}
          </div>
        )}
      </section>

      <section aria-labelledby="audit-events-heading" className="space-y-3 lg:col-span-6">
        <h2 id="audit-events-heading" className="text-[15px] font-semibold tracking-[-0.015em]">
          Catatan Aktivitas ({events.length})
        </h2>
        {events.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border px-5 py-8 text-center text-sm text-muted-foreground">
            Belum ada catatan aktivitas pada riwayat ini.
          </div>
        ) : (
          <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
            {events.map((ev) => (
              <div key={ev.seq} className="space-y-1.5 px-4 py-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-medium text-foreground">
                    {formatAuditActionLabel(ev.action)}
                  </span>
                  <span className="tabular text-[11.5px] text-subtle">
                    {formatWib(ev.occurredAt)}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  Oleh{' '}
                  <strong className="font-medium text-foreground">
                    {formatActorLabel(ev.actorRole, ev.actorType)}
                  </strong>
                </p>
                <TechDetails>
                  <p>
                    #{ev.seq} · {ev.action} · {ev.entityType}
                  </p>
                  <p>
                    prev:{formatShortHash(ev.prevHash)} → hash:{formatShortHash(ev.hash)}
                  </p>
                </TechDetails>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
