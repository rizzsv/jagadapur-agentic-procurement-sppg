'use client';

import { formatShortHash, formatWib, type ApprovalSummaryView } from '@dapurjaga/shared';
import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState, useSyncExternalStore } from 'react';

import { formatGateTitle } from '@/components/agent/tool-labels';
import { Badge } from '@/components/ui/badge';
import { ComplianceRulesCard } from '@/features/exceptions/compliance-rules-card';
import { ApiError, fetchActiveRules, fetchApprovals, type ActiveRuleConfig } from '@/lib/api';
import { getSession, subscribeSession } from '@/lib/auth';
import { formatApprovalStatusLabel } from '@/lib/labels';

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
        setQueueError(toErrorMessage(err, 'Gagal memuat daftar pengecualian.'));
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
        setRulesError(toErrorMessage(err, 'Gagal memuat aturan belanja aktif.'));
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
    <div className="space-y-8">
      <header className="border-b border-border pb-6">
        <h1 className="text-[26px] leading-tight font-semibold tracking-[-0.025em] text-foreground">
          Aturan Belanja
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Setiap pesanan diperiksa otomatis terhadap 10 aturan belanja. Hanya pengecualian atau
          penolakan yang perlu Anda tinjau.
        </p>
      </header>

      <section aria-labelledby="exceptions-queue-heading" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2
              id="exceptions-queue-heading"
              className="text-[15px] font-semibold tracking-[-0.015em] text-foreground"
            >
              Perlu Tinjauan Khusus
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Pengecualian aturan, usulan retur, dan penolakan yang tercatat di laporan periode.
            </p>
          </div>
          <Badge
            variant={pending.length > 0 ? 'warn' : 'pass'}
            className="border-none px-2.5 py-0.5 text-xs"
          >
            {pending.length} menunggu
          </Badge>
        </div>

        {!session ? (
          <div className="rounded-2xl border border-dashed border-border px-5 py-6 text-sm text-muted-foreground">
            Masuk dengan akun demo untuk memantau permintaan pengecualian.{' '}
            <Link href="/login" className="font-semibold text-primary hover:underline">
              Masuk Demo →
            </Link>
          </div>
        ) : queueError ? (
          <div
            role="alert"
            className="rounded-2xl border border-fail/25 bg-fail-surface px-4 py-3 text-xs text-fail"
          >
            {queueError}
          </div>
        ) : queueLoading ? (
          <div className="h-20 animate-pulse rounded-2xl bg-grouped" />
        ) : queueItems.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border px-5 py-6 text-center text-sm text-muted-foreground">
            Semua belanja sesuai aturan — belum ada pengecualian yang menunggu saat ini.
          </div>
        ) : (
          <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
            {queueItems.map((item) => (
              <Link
                key={item.id}
                href={`/approvals/${item.id}`}
                className="flex items-center justify-between gap-4 px-5 py-4 transition-colors hover:bg-grouped/60"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-foreground">
                      {formatGateTitle(item.gate)}
                    </span>
                    <Badge
                      variant="neutral"
                      className="border-none px-2 py-0.5 font-mono text-[11px]"
                    >
                      {item.gate}
                    </Badge>
                    <Badge
                      variant={item.status === 'REJECTED' ? 'fail' : 'warn'}
                      className="border-none px-2 py-0.5 text-[11px]"
                    >
                      {formatApprovalStatusLabel(item.status)}
                    </Badge>
                  </div>
                  <p className="truncate text-sm font-medium text-foreground">{item.summary}</p>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-xs text-muted-foreground">
                    <span>
                      Dibuat: <span className="tabular">{formatWib(item.createdAt)}</span>
                    </span>
                    <span className="font-mono text-[11px] text-subtle">
                      {formatShortHash(item.payloadHash)}
                    </span>
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 shrink-0 text-subtle" aria-hidden="true" />
              </Link>
            ))}
          </div>
        )}
      </section>

      <ComplianceRulesCard
        rules={rules}
        loading={rulesLoading}
        error={rulesError}
        isAuthenticated={session !== null}
      />
    </div>
  );
}
