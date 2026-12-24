'use client';

import { formatShortHash, formatWib, type ApprovalSummaryView } from '@dapurjaga/shared';
import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState, useSyncExternalStore } from 'react';

import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ComplianceRulesCard } from '@/features/exceptions/compliance-rules-card';
import { ApiError, fetchActiveRules, fetchApprovals, type ActiveRuleConfig } from '@/lib/api';
import { getSession, subscribeSession } from '@/lib/auth';

function getServerSnapshot(): null {
  return null;
}

function toErrorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError ? `${err.code}: ${err.message}` : fallback;
}

export default function ExceptionsPage() {
  const session = useSyncExternalStore(subscribeSession, getSession, getServerSnapshot);
  const [pending, setPending] = useState<readonly ApprovalSummaryView[]>([]);
  const [rejected, setRejected] = useState<readonly ApprovalSummaryView[]>([]);
  const [queueLoading, setQueueLoading] = useState(false);
  const [queueError, setQueueError] = useState<string | null>(null);
  const [rules, setRules] = useState<ActiveRuleConfig | null>(null);
  const [rulesLoading, setRulesLoading] = useState(false);
  const [rulesError, setRulesError] = useState<string | null>(null);

  useEffect(() => {
    if (!session) {
      setPending([]);
      setRejected([]);
      setRules(null);
      return;
    }
    const controller = new AbortController();
    let active = true;
    setQueueLoading(true);
    setQueueError(null);
    setRulesLoading(true);
    setRulesError(null);

    void Promise.all([
      fetchApprovals(session.accessToken, 'PENDING', controller.signal),
      fetchApprovals(session.accessToken, 'REJECTED', controller.signal),
    ])
      .then(([p, r]) => {
        if (!active) return;
        setPending(p.data.filter((item) => item.gate === 'G2' || item.gate === 'G3'));
        setRejected(r.data);
      })
      .catch((err: unknown) => {
        if (!active || controller.signal.aborted) return;
        setQueueError(toErrorMessage(err, 'Gagal memuat antrean pengecualian.'));
      })
      .finally(() => {
        if (active) setQueueLoading(false);
      });

    void fetchActiveRules(session.accessToken, controller.signal)
      .then((activeRules) => {
        if (!active) return;
        setRules(activeRules);
      })
      .catch((err: unknown) => {
        if (!active || controller.signal.aborted) return;
        setRulesError(toErrorMessage(err, 'Gagal memuat parameter aturan aktif dari API.'));
      })
      .finally(() => {
        if (active) setRulesLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [session]);

  const queueItems = [...pending, ...rejected];

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
          Mesin Aturan Deterministik · R1–R10
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-foreground">
          Antrean Pengecualian &amp; Kepatuhan
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Aturan dievaluasi di kode backend, bukan di prompt LLM. Hanya anomali yang masuk antrean
          manusia.
        </p>
      </div>

      <Card className="bg-surface">
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle className="text-base">
              Permintaan Pengecualian (G2 / G3) &amp; Penolakan
            </CardTitle>
            <CardDescription>
              Setiap pengecualian yang disetujui otomatis tercatat di laporan periode.
            </CardDescription>
          </div>
          <Badge variant={pending.length > 0 ? 'warn' : 'pass'}>{pending.length} menunggu</Badge>
        </CardHeader>
        <CardContent className="space-y-3">
          {!session ? (
            <div className="rounded-xl border border-dashed border-border p-5 text-center text-sm text-muted-foreground">
              Masuk dengan peran demo untuk memantau antrean pengecualian G2/G3.{' '}
              <Link href="/login" className="font-semibold text-primary hover:underline">
                Masuk Demo →
              </Link>
            </div>
          ) : queueError ? (
            <div
              role="alert"
              className="rounded-xl border border-fail/30 bg-fail-surface px-4 py-3 text-xs text-fail"
            >
              {queueError}
            </div>
          ) : queueLoading ? (
            <div className="h-20 animate-pulse rounded-xl bg-muted/60" />
          ) : queueItems.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border p-5 text-center text-sm text-muted-foreground">
              Tidak ada pengecualian G2/G3 yang menunggu saat ini.
            </p>
          ) : (
            queueItems.map((item) => (
              <Link
                key={item.id}
                href={`/approvals/${item.id}`}
                className="flex items-center justify-between gap-3 rounded-xl border border-border p-3.5 hover:border-primary/40 hover:bg-muted/30"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Badge
                      variant={item.status === 'REJECTED' ? 'fail' : 'warn'}
                      className="text-xs"
                    >
                      {item.gate} · {item.status}
                    </Badge>
                    <span className="font-mono text-xs text-muted-foreground">
                      {formatShortHash(item.payloadHash)}
                    </span>
                  </div>
                  <p className="mt-1 truncate text-sm font-medium text-foreground">
                    {item.summary}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Dibuat: <span className="tabular">{formatWib(item.createdAt)}</span>
                  </p>
                </div>
                <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              </Link>
            ))
          )}
        </CardContent>
      </Card>

      <ComplianceRulesCard
        rules={rules}
        loading={rulesLoading}
        error={rulesError}
        isAuthenticated={session !== null}
      />
    </div>
  );
}
