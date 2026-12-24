'use client';

import type { AgentStepDetail, AuditEventView, AuditVerification } from '@dapurjaga/shared';
import { ArrowRight, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { Button } from '@/components/ui/button';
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
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Gagal memuat riwayat aktivitas.',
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
      <div className="rounded-2xl border border-border bg-surface p-6">
        <h1 className="text-lg font-semibold tracking-[-0.02em] text-foreground">
          Masuk untuk Membuka Riwayat Aktivitas
        </h1>
        <p className="mt-1.5 text-sm text-muted-foreground">
          Semua peran dapat meninjau catatan langkah asisten dan riwayat persetujuan secara
          transparan.
        </p>
        <Link
          href="/login"
          className="mt-5 inline-flex h-9 items-center gap-2 rounded-full bg-primary px-4 text-[13px] font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
        >
          Masuk Demo
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <header className="flex flex-col justify-between gap-4 border-b border-border pb-6 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-[26px] leading-tight font-semibold tracking-[-0.025em] text-foreground">
            Riwayat Aktivitas
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Seluruh langkah asisten dan keputusan persetujuan tersimpan permanen dan dapat
            diverifikasi.
            {resolvedRunId ? (
              <span className="ml-2 font-mono text-xs text-subtle">
                ID: {resolvedRunId.slice(0, 10)}
              </span>
            ) : null}
          </p>
        </div>

        <Button
          variant="secondary"
          disabled={loading}
          onClick={() => {
            void loadAudit();
          }}
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          Verifikasi Ulang
        </Button>
      </header>

      {error ? (
        <div
          role="alert"
          className="rounded-2xl border border-fail/25 bg-fail-surface px-4 py-3 text-sm text-fail"
        >
          {error}
        </div>
      ) : null}

      {verification ? <AuditVerificationBanner verification={verification} /> : null}

      {loading && !verification ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="h-56 animate-pulse rounded-2xl bg-grouped" />
          <div className="h-56 animate-pulse rounded-2xl bg-grouped" />
        </div>
      ) : (
        <AuditReplayPanels steps={steps} events={events} />
      )}
    </div>
  );
}
