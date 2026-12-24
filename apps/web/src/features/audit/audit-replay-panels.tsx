import {
  formatShortHash,
  formatWib,
  type AgentStepDetail,
  type AuditEventView,
  type AuditVerification,
} from '@dapurjaga/shared';
import {
  CheckCircle2,
  ChevronDown,
  History,
  Link2,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

interface AuditVerificationBannerProps {
  readonly verification: AuditVerification;
}

export function AuditVerificationBanner({ verification }: AuditVerificationBannerProps) {
  return (
    <Card
      className={
        verification.valid
          ? 'border-pass/30 bg-pass-surface/50'
          : 'border-fail/40 bg-fail-surface/70'
      }
    >
      <CardContent className="flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="flex items-start gap-3">
          {verification.valid ? (
            <ShieldCheck className="mt-0.5 h-6 w-6 shrink-0 text-pass" aria-hidden="true" />
          ) : (
            <ShieldAlert className="mt-0.5 h-6 w-6 shrink-0 text-fail" aria-hidden="true" />
          )}
          <div>
            <p className="text-sm font-semibold text-foreground">
              {verification.valid
                ? 'Rantai Hash Audit Utuh (Terverifikasi)'
                : `Rantai Hash Terputus pada Urutan #${String(verification.brokenAtSeq ?? '?')}`}
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {verification.valid
                ? `${String(verification.eventCount)} peristiwa diperiksa ulang dari genesis hash tanpa perubahan.`
                : (verification.reason ?? 'Perbedaan hash terdeteksi pada log audit.')}
            </p>
          </div>
        </div>
        <div className="text-right font-mono text-xs text-muted-foreground">
          <p>Seq terakhir: #{verification.lastSeq}</p>
          {verification.lastHash ? <p>Hash: {formatShortHash(verification.lastHash)}</p> : null}
        </div>
      </CardContent>
    </Card>
  );
}

interface AuditReplayPanelsProps {
  readonly steps: readonly AgentStepDetail[];
  readonly events: readonly AuditEventView[];
}

export function AuditReplayPanels({ steps, events }: AuditReplayPanelsProps) {
  return (
    <div className="grid gap-5 lg:grid-cols-12">
      <Card className="bg-surface lg:col-span-6">
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="text-base">Replay Langkah Agen ({steps.length})</CardTitle>
            <History className="h-4 w-4 text-primary" aria-hidden="true" />
          </div>
          <CardDescription>
            Argumen tervalidasi Zod, ringkasan hasil, durasi, dan token per langkah.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2.5">
          {steps.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border p-5 text-center text-sm text-muted-foreground">
              Belum ada langkah agen untuk run ini.
            </p>
          ) : (
            steps.map((step) => (
              <details key={step.sequence} className="rounded-xl border border-border bg-muted/20">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
                  <div className="flex min-w-0 items-center gap-2">
                    {step.ok ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-pass" aria-hidden="true" />
                    ) : (
                      <XCircle className="h-4 w-4 shrink-0 text-fail" aria-hidden="true" />
                    )}
                    <span className="truncate font-mono font-semibold text-foreground">
                      #{step.sequence} · {step.toolName ?? step.type}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2 text-muted-foreground">
                    {step.durationMs !== null ? (
                      <span className="tabular">{step.durationMs} ms</span>
                    ) : null}
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  </div>
                </summary>
                <div className="space-y-2 border-t border-border px-3.5 py-3 text-xs">
                  <p className="text-foreground">{step.summary}</p>
                  <p className="text-muted-foreground">
                    Waktu: <span className="tabular">{formatWib(step.at)}</span>
                    {step.model ? ` · Model: ${step.model}` : ''}
                  </p>
                  {step.args !== null && step.args !== undefined ? (
                    <pre className="overflow-x-auto rounded-lg bg-surface p-2 font-mono text-[11px] text-foreground">
                      {JSON.stringify(step.args, null, 2)}
                    </pre>
                  ) : null}
                </div>
              </details>
            ))
          )}
        </CardContent>
      </Card>

      <Card className="bg-surface lg:col-span-6">
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="text-base">Log Audit Berantai ({events.length})</CardTitle>
            <Link2 className="h-4 w-4 text-primary" aria-hidden="true" />
          </div>
          <CardDescription>
            Setiap baris membawa <code>prevHash</code> dan <code>hash</code> SHA-256.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2.5">
          {events.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border p-5 text-center text-sm text-muted-foreground">
              Belum ada peristiwa audit untuk run ini.
            </p>
          ) : (
            events.map((ev) => (
              <div
                key={ev.seq}
                className="rounded-xl border border-border bg-surface p-3.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Badge variant="neutral" className="px-2 py-0.5 font-mono text-[11px]">
                      #{ev.seq}
                    </Badge>
                    <span className="font-semibold text-foreground">{ev.action}</span>
                  </div>
                  <span className="tabular text-muted-foreground">{formatWib(ev.occurredAt)}</span>
                </div>
                <p className="mt-1.5 text-muted-foreground">
                  Aktor: <strong className="text-foreground">{ev.actorRole ?? ev.actorType}</strong>{' '}
                  · Entitas: <code>{ev.entityType}</code>
                </p>
                <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                  prev:{formatShortHash(ev.prevHash)} → hash:{formatShortHash(ev.hash)}
                </p>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
