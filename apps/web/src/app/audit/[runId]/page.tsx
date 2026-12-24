'use client';

import type { AgentStepDetail, AuditEventView, AuditVerification } from '@dapurjaga/shared';
import { ArrowRight, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { AuditReplayPanels, AuditVerificationBanner } from '@/features/audit/audit-replay-panels';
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
      setError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Gagal memuat jejak audit.',
      );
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

      {verification ? <AuditVerificationBanner verification={verification} /> : null}

      {loading && !verification ? (
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="h-56 animate-pulse rounded-card bg-muted/60" />
          <div className="h-56 animate-pulse rounded-card bg-muted/60" />
        </div>
      ) : (
        <AuditReplayPanels steps={steps} events={events} />
      )}
    </div>
  );
}
