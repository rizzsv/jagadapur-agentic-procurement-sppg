'use client';

import { formatShortHash, formatWib, type ApprovalSummaryView } from '@dapurjaga/shared';
import { AlertTriangle, ArrowRight, PackageCheck, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ApiError, fetchApprovals } from '@/lib/api';
import { getSession, subscribeSession } from '@/lib/auth';
import { formatApprovalStatusLabel } from '@/lib/labels';

type GateFilter = 'ALL' | 'G1' | 'G3';

const getServerSnapshot = (): null => null;

export default function ReceiptsPage() {
  const session = useSyncExternalStore(subscribeSession, getSession, getServerSnapshot);
  const [filter, setFilter] = useState<GateFilter>('ALL');
  const [items, setItems] = useState<readonly ApprovalSummaryView[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadApprovedOrders = useCallback(async () => {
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
        err instanceof ApiError
          ? `${err.code}: ${err.message}`
          : 'Gagal memuat daftar PO disetujui dari API.',
      );
    } finally {
      setLoading(false);
    }
  }, [session]);

  useEffect(() => {
    void loadApprovedOrders();
  }, [loadApprovedOrders]);

  const counts = {
    ALL: items.length,
    G1: items.filter((i) => i.gate === 'G1').length,
    G3: items.filter((i) => i.gate === 'G3').length,
  };
  const visible = filter === 'ALL' ? items : items.filter((i) => i.gate === filter);

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
            Cocok Tiga Dokumen · Aturan R7
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-foreground">
            Penerimaan Barang &amp; 3-Way Matching
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Gerbang PO (G1/G3) disetujui dari database yang menunggu pencatatan barang datang.
          </p>
        </div>
        {session ? (
          <div className="flex flex-wrap items-center gap-2">
            {(['ALL', 'G1', 'G3'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => {
                  setFilter(tab);
                }}
                className={`cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-medium ${
                  filter === tab
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border bg-surface text-muted-foreground hover:bg-muted'
                }`}
              >
                {tab === 'ALL'
                  ? `Semua (${String(counts.ALL)})`
                  : `${tab} (${String(counts[tab])})`}
              </button>
            ))}
            <Button
              variant="secondary"
              size="sm"
              disabled={loading}
              onClick={() => void loadApprovedOrders()}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Segarkan
            </Button>
          </div>
        ) : null}
      </div>

      <div
        role="status"
        className="flex items-start gap-2.5 rounded-2xl border border-warn/30 bg-warn-surface px-4 py-3 text-xs font-medium text-foreground"
      >
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden="true" />
        <p>
          Pencatatan bukti terima dapur dan pencocokan 3 dokumen (PO–Terima–Tagihan) sedang
          disiapkan. Daftar di bawah menampilkan persetujuan PO (G1/G3) aktif di sistem.
        </p>
      </div>

      <Card className="bg-surface">
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle className="text-base">Gerbang PO Disetujui (Menunggu Penerimaan)</CardTitle>
            <CardDescription>
              Persetujuan PO berstatus Disetujui &amp; Terpakai yang menunggu verifikasi barang.
            </CardDescription>
          </div>
          <PackageCheck className="h-5 w-5 text-primary" aria-hidden="true" />
        </CardHeader>
        <CardContent className="space-y-3">
          {!session ? (
            <div className="rounded-xl border border-dashed border-border p-6 text-center">
              <p className="text-sm text-muted-foreground">
                Masuk dengan peran demo untuk melihat gerbang PO disetujui yang menunggu penerimaan.
              </p>
              <Link
                href="/login"
                className="mt-4 inline-flex h-9 items-center gap-2 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground"
              >
                Masuk Peran Demo <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
          ) : error ? (
            <div
              role="alert"
              className="rounded-xl border border-fail/30 bg-fail-surface px-4 py-3 text-xs text-fail"
            >
              {error}
            </div>
          ) : loading ? (
            <div role="status" aria-label="Memuat gerbang PO disetujui" className="space-y-2">
              <div className="h-16 animate-pulse rounded-xl bg-muted/60" />
              <div className="h-16 animate-pulse rounded-xl bg-muted/60" />
            </div>
          ) : visible.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              Belum ada gerbang {filter === 'ALL' ? 'G1/G3' : filter} berstatus disetujui di
              database. Jalankan agen belanja lalu setujui G1 untuk melihat PO di sini.
            </p>
          ) : (
            visible.map((item) => (
              <Link
                key={item.id}
                href={`/approvals/${item.id}`}
                className="flex items-center justify-between gap-3 rounded-xl border border-border p-3.5 hover:border-primary/40 hover:bg-muted/30"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={item.gate === 'G3' ? 'warn' : 'pass'} className="text-xs">
                      {item.gate} · {formatApprovalStatusLabel(item.status)}
                    </Badge>
                    <span className="font-mono text-xs text-muted-foreground">
                      {formatShortHash(item.payloadHash)}
                    </span>
                  </div>
                  <p className="mt-1 truncate text-sm font-medium text-foreground">
                    {item.summary}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Disetujui:{' '}
                    <span className="tabular">{formatWib(item.decidedAt ?? item.createdAt)}</span>
                  </p>
                </div>
                <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              </Link>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
