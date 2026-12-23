'use client';

import {
  formatShortHash,
  formatWib,
  type AgentStepDetail,
  type AuditEventView,
  type AuditVerification,
} from '@dapurjaga/shared';
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  History,
  Link2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  ApiError,
  fetchActiveDashboard,
  fetchAgentRunAudit,
  fetchAgentRunSteps,
  fetchAuditVerification,
} from '@/lib/api';
import { getSession, subscribeSession } from '@/lib/auth';

function getServerSnapshot(): null {
  return null;
}

export default function AuditReplayPage() {
  const params = useParams<{ runId: string }>();
  const rawRunId = params.runId;
  const session = useSyncExternalStore(subscribeSession, getSession, getServerSnapshot);

  const [resolvedRunId, setResolvedRunId] = useState<string | null>(
    rawRunId === 'latest' ? null : rawRunId,
  );
  const [verification, setVerification] = useState<AuditVerification | null>(null);
  const [steps, setSteps] = useState<readonly AgentStepDetail[]>([]);
  const [events, setEvents] = useState<readonly AuditEventView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadAudit = useCallback(async () => {
    if (!session) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const verify = await fetchAuditVerification(session.accessToken);
      setVerification(verify);

      let targetRunId: string | null = rawRunId === 'latest' ? null : rawRunId;
      if (!targetRunId) {
        const dash = await fetchActiveDashboard(session.accessToken);
        targetRunId = dash.lastRun?.runId ?? null;
      }
      setResolvedRunId(targetRunId);

      if (targetRunId) {
        const [stepList, auditList] = await Promise.all([
          fetchAgentRunSteps(session.accessToken, targetRunId),
          fetchAgentRunAudit(session.accessToken, targetRunId),
        ]);
        setSteps(stepList.steps);
        setEvents(auditList.events);
      } else {
        setSteps([]);
        setEvents([]);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setError(`${err.code}: ${err.message}`);
      } else {
        setError('Gagal memuat jejak audit.');
      }
    } finally {
      setLoading(false);
    }
  }, [session, rawRunId]);

  useEffect(() => {
    void loadAudit();
  }, [loadAudit]);

  if (!session) {
    return (
      <Card className="bg-surface">
        <CardHeader>
          <CardTitle>Masuk untuk Membuka Jejak Audit</CardTitle>
          <CardDescription>
            Semua peran demo (Pengawas Keuangan, Kepala SPPG, Mitra) dapat membaca rantai audit
            append-only dan replay langkah agen.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Link
            href="/login"
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            Masuk Peran Demo
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
            Replay &amp; Integritas Rantai Hash
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-foreground">
            Jejak Audit {resolvedRunId ? `· ${resolvedRunId.slice(0, 10)}` : ''}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Setiap keputusan manusia dan pemanggilan tool dirantai dengan SHA-256 (append-only).
          </p>
        </div>

        <Button
          variant="secondary"
          disabled={loading}
          onClick={() => {
            void loadAudit();
          }}
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Verifikasi Ulang
        </Button>
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-xl border border-fail/30 bg-fail-surface px-4 py-3 text-sm text-fail"
        >
          {error}
        </div>
      ) : null}

      {/* Hash Chain Verification Banner */}
      {verification ? (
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
      ) : null}

      {/* Two-section Replay: AgentStep + AuditEvent */}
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
                <details
                  key={step.sequence}
                  className="rounded-xl border border-border bg-muted/20"
                >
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
                    <span className="tabular text-muted-foreground">
                      {formatWib(ev.occurredAt)}
                    </span>
                  </div>
                  <p className="mt-1.5 text-muted-foreground">
                    Aktor:{' '}
                    <strong className="text-foreground">{ev.actorRole ?? ev.actorType}</strong> ·
                    Entitas: <code>{ev.entityType}</code>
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
    </div>
  );
}
