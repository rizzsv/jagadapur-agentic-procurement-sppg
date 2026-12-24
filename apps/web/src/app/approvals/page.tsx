'use client';

import {
  formatShortHash,
  formatWib,
  type ApprovalStatus,
  type ApprovalSummaryView,
} from '@dapurjaga/shared';
import { ArrowRight, CheckSquare, Clock, Fingerprint, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { formatGateTitle } from '@/components/agent/tool-labels';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ApiError, fetchApprovals } from '@/lib/api';
import { getSession, ROLE_LABELS, subscribeSession } from '@/lib/auth';
import { formatApprovalStatusLabel } from '@/lib/labels';

const STATUS_TABS = ['PENDING', 'APPROVED', 'CONSUMED', 'REJECTED', 'EXPIRED'] as const;

const BADGE_VARIANT: Readonly<Record<ApprovalStatus, 'pass' | 'warn' | 'fail'>> = {
  PENDING: 'warn',
  APPROVED: 'pass',
  CONSUMED: 'pass',
  REJECTED: 'fail',
  EXPIRED: 'fail',
};

const getServerSnapshot = (): null => null;

export default function ApprovalsQueuePage() {
  const session = useSyncExternalStore(subscribeSession, getSession, getServerSnapshot);
  const [status, setStatus] = useState<ApprovalStatus>('PENDING');
  const [items, setItems] = useState<readonly ApprovalSummaryView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadQueue = useCallback(async () => {
    if (!session) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      setItems((await fetchApprovals(session.accessToken, status)).data);
    } catch (err) {
      setError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Gagal memuat persetujuan.',
      );
    } finally {
      setLoading(false);
    }
  }, [session, status]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  if (!session) {
    return (
      <div className="rounded-2xl border border-border bg-surface p-6">
        <h1 className="text-lg font-semibold tracking-[-0.02em]">
          Masuk untuk Membuka Persetujuan
        </h1>
        <p className="mt-1.5 text-sm text-muted-foreground">
          Pilih akun Kepala SPPG atau Perwakilan Mitra untuk meninjau pengajuan belanja dan
          pembayaran.
        </p>
        <Link
          href="/login"
          className="mt-5 inline-flex h-9 items-center gap-2 rounded-full bg-primary px-4 text-[13px] font-semibold text-primary-foreground hover:bg-primary/90"
        >
          Masuk Demo <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-col justify-between gap-4 border-b border-border pb-6 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-[26px] leading-tight font-semibold tracking-[-0.025em]">
            Persetujuan
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Tinjau pengajuan belanja, pengecualian aturan, dan pembayaran sebelum diproses.
          </p>
        </div>
        <Button variant="secondary" size="md" disabled={loading} onClick={() => void loadQueue()}>
          <RefreshCw
            className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          Muat Ulang
        </Button>
      </header>

      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter status persetujuan">
        {STATUS_TABS.map((value) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={value === status}
            onClick={() => {
              setStatus(value);
            }}
            className={`cursor-pointer rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ${
              value === status
                ? 'bg-foreground text-surface'
                : 'bg-grouped text-muted-foreground hover:text-foreground'
            }`}
          >
            {formatApprovalStatusLabel(value)}
          </button>
        ))}
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-2xl border border-fail/25 bg-fail-surface px-4 py-3 text-sm text-fail"
        >
          {error}
        </div>
      ) : null}

      {loading ? (
        <div className="space-y-2.5">
          <div className="h-24 animate-pulse rounded-2xl bg-grouped" />
          <div className="h-24 animate-pulse rounded-2xl bg-grouped" />
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border px-6 py-12 text-center">
          <CheckSquare className="h-7 w-7 text-subtle" aria-hidden="true" />
          <p className="text-sm font-medium text-foreground">
            Tidak ada persetujuan berstatus {formatApprovalStatusLabel(status).toLowerCase()}.
          </p>
          <p className="max-w-sm text-xs text-muted-foreground">
            Jalankan asisten belanja dari halaman Ringkasan untuk membuat pengajuan baru.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
          {items.map((item) => (
            <Link
              key={item.id}
              href={`/approvals/${item.id}`}
              className="flex items-start justify-between gap-4 px-5 py-4 transition-colors hover:bg-grouped/60"
            >
              <div className="min-w-0 space-y-1.5">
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
                    variant={BADGE_VARIANT[item.status]}
                    className="border-none px-2 py-0.5 text-[11px]"
                  >
                    {formatApprovalStatusLabel(item.status)}
                  </Badge>
                </div>
                <p className="text-sm font-medium text-foreground">{item.summary}</p>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  <span>
                    Penyetuju: {item.requiredRoles.map((r) => ROLE_LABELS[r]).join(' & ')}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span className="tabular">{formatWib(item.expiresAt)}</span>
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] text-subtle">
                    <Fingerprint className="h-3 w-3 text-primary" aria-hidden="true" />
                    {formatShortHash(item.payloadHash)}
                  </span>
                </div>
              </div>
              <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-subtle" aria-hidden="true" />
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
