'use client';

import { formatShortHash, formatWib, type ApprovalSummaryView } from '@dapurjaga/shared';
import { ArrowRight, Info, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { formatGateTitle } from '@/components/agent/tool-labels';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ApiError, fetchApprovals } from '@/lib/api';
import { getSession, subscribeSession } from '@/lib/auth';
import { formatApprovalStatusLabel } from '@/lib/labels';

type GateFilter = 'ALL' | 'G1' | 'G3';

const getServerSnapshot = (): null => null;
const FILTER_LABELS: Readonly<Record<GateFilter, string>> = {
  ALL: 'Semua',
  G1: 'Pesanan',
  G3: 'Retur & Selisih',
};

export default function ReceiptsPage() {
  const session = useSyncExternalStore(subscribeSession, getSession, getServerSnapshot);
  const [filter, setFilter] = useState<GateFilter>('ALL');
  const [items, setItems] = useState<readonly ApprovalSummaryView[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadOrders = useCallback(async () => {
    if (!session) {
      setItems([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [approved, consumed] = await Promise.all([
        fetchApprovals(session.accessToken, 'APPROVED'),
        fetchApprovals(session.accessToken, 'CONSUMED'),
      ]);
      setItems(
        [...approved.data, ...consumed.data].filter((i) => i.gate === 'G1' || i.gate === 'G3'),
      );
    } catch (err) {
      setError(
        err instanceof ApiError ? `${err.code}: ${err.message}` : 'Gagal memuat pesanan disetujui.',
      );
    } finally {
      setLoading(false);
    }
  }, [session]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  const visible = filter === 'ALL' ? items : items.filter((i) => i.gate === filter);
  const countFor = (tab: GateFilter) =>
    tab === 'ALL' ? items.length : items.filter((i) => i.gate === tab).length;

  return (
    <div className="space-y-6">
      <header className="flex flex-col justify-between gap-4 border-b border-border pb-6 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-[26px] leading-tight font-semibold tracking-[-0.025em]">
            Penerimaan Barang
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Pesanan yang sudah disetujui dan menunggu pencatatan kedatangan bahan di dapur.
          </p>
        </div>
        {session ? (
          <Button
            variant="secondary"
            size="md"
            disabled={loading}
            onClick={() => void loadOrders()}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Segarkan
          </Button>
        ) : null}
      </header>

      <div
        role="status"
        className="flex items-start gap-2.5 rounded-2xl border border-border bg-grouped/70 px-4 py-3 text-xs leading-relaxed text-muted-foreground"
      >
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        <p>
          Pencatatan bukti terima dan pencocokan nota dapur sedang disiapkan. Daftar berikut
          menampilkan pesanan aktif yang telah disetujui.
        </p>
      </div>

      {!session ? (
        <div className="rounded-2xl border border-dashed border-border px-6 py-10 text-center">
          <p className="text-sm text-muted-foreground">
            Masuk dengan akun demo untuk melihat pesanan yang siap diterima di dapur.
          </p>
          <Link
            href="/login"
            className="mt-4 inline-flex h-9 items-center gap-2 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:bg-primary/90"
          >
            Masuk Demo <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter jenis pesanan">
            {(['ALL', 'G1', 'G3'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={filter === tab}
                onClick={() => {
                  setFilter(tab);
                }}
                className={`cursor-pointer rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ${
                  filter === tab
                    ? 'bg-foreground text-surface'
                    : 'bg-grouped text-muted-foreground hover:text-foreground'
                }`}
              >
                {FILTER_LABELS[tab]} ({String(countFor(tab))})
              </button>
            ))}
          </div>

          {error ? (
            <div
              role="alert"
              className="rounded-2xl border border-fail/25 bg-fail-surface px-4 py-3 text-xs text-fail"
            >
              {error}
            </div>
          ) : loading ? (
            <div
              role="status"
              aria-label="Memuat daftar pesanan disetujui"
              className="h-24 animate-pulse rounded-2xl bg-grouped"
            />
          ) : visible.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border px-6 py-10 text-center text-sm text-muted-foreground">
              Belum ada pesanan disetujui untuk kategori ini.
            </div>
          ) : (
            <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
              {visible.map((item) => (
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
                        variant={item.gate === 'G3' ? 'warn' : 'pass'}
                        className="border-none px-2 py-0.5 text-[11px]"
                      >
                        {formatApprovalStatusLabel(item.status)}
                      </Badge>
                    </div>
                    <p className="truncate text-sm font-medium text-foreground">{item.summary}</p>
                    <p className="text-xs text-muted-foreground">
                      Disetujui:{' '}
                      <span className="tabular">{formatWib(item.decidedAt ?? item.createdAt)}</span>
                      <span className="ml-3 font-mono text-[11px] text-subtle">
                        {formatShortHash(item.payloadHash)}
                      </span>
                    </p>
                  </div>
                  <ArrowRight className="h-4 w-4 shrink-0 text-subtle" aria-hidden="true" />
                </Link>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
