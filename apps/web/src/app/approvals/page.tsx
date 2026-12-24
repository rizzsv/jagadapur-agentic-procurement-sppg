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

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : 'Gagal memuat antrean persetujuan.',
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
      <Card className="bg-surface">
        <CardHeader>
          <CardTitle>Masuk untuk Membuka Antrean Persetujuan</CardTitle>
          <CardDescription>
            Pilih peran Kepala SPPG (Dimas) atau Mitra untuk meninjau gerbang G1–G5.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Link
            href="/login"
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            Masuk Peran Demo <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
            Gerbang Manusia (HITL) · Mobile-First
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-foreground">
            Antrean Persetujuan G1–G5
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Setiap keputusan terikat hash SHA-256 isi dokumen dan berlaku maksimal 12 jam.
          </p>
        </div>
        <Button
          variant="secondary"
          size="md"
          disabled={loading}
          onClick={() => {
            void loadQueue();
          }}
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Muat Ulang
        </Button>
      </div>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filter status persetujuan">
        {STATUS_TABS.map((value) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={value === status}
            onClick={() => {
              setStatus(value);
            }}
            className={`cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors ${
              value === status
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border bg-surface text-muted-foreground hover:bg-muted hover:text-foreground'
            }`}
          >
            {formatApprovalStatusLabel(value)}
          </button>
        ))}
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-xl border border-fail/30 bg-fail-surface px-4 py-3 text-sm text-fail"
        >
          {error}
        </div>
      ) : null}

      {loading ? (
        <div className="space-y-3">
          <div className="h-28 animate-pulse rounded-card border border-border bg-muted/60" />
        </div>
      ) : items.length === 0 ? (
        <Card className="bg-surface">
          <CardContent className="flex flex-col items-center gap-2 py-10 text-center">
            <CheckSquare className="h-8 w-8 text-muted-foreground/60" aria-hidden="true" />
            <p className="text-sm font-medium text-foreground">
              Tidak ada persetujuan dengan status {formatApprovalStatusLabel(status).toLowerCase()}.
            </p>
            <p className="max-w-sm text-xs text-muted-foreground">
              Jalankan agen dari Dashboard sebagai Pengawas Keuangan untuk memunculkan gerbang G1.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-3">
          {items.map((item) => (
            <Link
              key={item.id}
              href={`/approvals/${item.id}`}
              className="flex items-start justify-between gap-3 rounded-card border border-border bg-surface p-4 shadow-xs transition-colors hover:border-primary/40 hover:bg-muted/25"
            >
              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={BADGE_VARIANT[item.status]} className="px-2.5 py-0.5 text-xs">
                    {item.gate} · {formatApprovalStatusLabel(item.status)}
                  </Badge>
                  <span className="inline-flex items-center gap-1 font-mono text-xs text-muted-foreground">
                    <Fingerprint className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                    {formatShortHash(item.payloadHash)}
                  </span>
                </div>
                <p className="text-sm font-semibold text-foreground sm:text-base">{item.summary}</p>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                    Kedaluwarsa: <span className="tabular">{formatWib(item.expiresAt)}</span>
                  </span>
                  <span>Wajib: {item.requiredRoles.map((r) => ROLE_LABELS[r]).join(' + ')}</span>
                </div>
              </div>
              <ArrowRight
                className="mt-1 h-5 w-5 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
