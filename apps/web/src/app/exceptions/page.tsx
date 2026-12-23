'use client';

import { formatShortHash, formatWib, type ApprovalSummaryView } from '@dapurjaga/shared';
import { AlertTriangle, ArrowRight, Ban, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState, useSyncExternalStore } from 'react';

import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { fetchApprovals } from '@/lib/api';
import { getSession, subscribeSession } from '@/lib/auth';

function getServerSnapshot(): null {
  return null;
}

const COMPLIANCE_RULES: readonly {
  readonly code: string;
  readonly title: string;
  readonly policy: string;
  readonly exemptible: boolean;
}[] = [
  {
    code: 'R1',
    title: 'Harga ≤ HET / HAP',
    policy: 'Diblokir otomatis; pengecualian hanya lewat G2 dengan alasan tertulis.',
    exemptible: true,
  },
  {
    code: 'R2',
    title: 'Sebaran Pemasok (≥15 pemasok, pangsa ≤20%)',
    policy: 'Agen menyebar ulang pesanan; pengecualian wajib lewat G2.',
    exemptible: true,
  },
  {
    code: 'R3',
    title: 'Prioritas Pemasok Lokal',
    policy: 'Memberi peringatan dan mengusulkan alternatif pemasok lokal.',
    exemptible: true,
  },
  {
    code: 'R4',
    title: 'Larangan Barang Bersubsidi (Minyakita, LPG 3 kg, Beras SPHP)',
    policy: 'Ditolak keras. Tidak dapat dikecualikan di gerbang mana pun.',
    exemptible: false,
  },
  {
    code: 'R5',
    title: 'Batas Biaya Bahan per Porsi (Rp8.000 / Rp10.000)',
    policy: 'Agen mengusulkan substitusi bahan agar masuk pagu kelompok porsi.',
    exemptible: false,
  },
  {
    code: 'R7',
    title: 'Biaya Riil Nota & Toleransi Selisih 2%',
    policy: 'Selisih di atas 2% menahan pembayaran dan memicu gerbang G3.',
    exemptible: false,
  },
  {
    code: 'R9',
    title: '7 Komoditas Wajib Kanal Pengadaan',
    policy: 'Beras, minyak goreng, ayam, telur, sapi, ikan, susu ditandai kanal wajib.',
    exemptible: true,
  },
  {
    code: 'R10',
    title: 'Batas Maksimal 3.000 Porsi/Hari',
    policy: 'Input menu di atas kapasitas harian ditolak.',
    exemptible: false,
  },
];

export default function ExceptionsPage() {
  const session = useSyncExternalStore(subscribeSession, getSession, getServerSnapshot);
  const [pending, setPending] = useState<readonly ApprovalSummaryView[]>([]);
  const [rejected, setRejected] = useState<readonly ApprovalSummaryView[]>([]);

  useEffect(() => {
    if (!session) return;
    let active = true;
    void Promise.all([
      fetchApprovals(session.accessToken, 'PENDING'),
      fetchApprovals(session.accessToken, 'REJECTED'),
    ])
      .then(([p, r]) => {
        if (!active) return;
        setPending(p.data.filter((item) => item.gate === 'G2' || item.gate === 'G3'));
        setRejected(r.data);
      })
      .catch(() => {
        // Keep page readable even if API is offline.
      });
    return () => {
      active = false;
    };
  }, [session]);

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

      {/* Active Exceptions Queue */}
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
          {pending.length === 0 && rejected.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border p-5 text-center text-sm text-muted-foreground">
              Tidak ada pengecualian G2/G3 yang menunggu saat ini.
            </p>
          ) : (
            [...pending, ...rejected].map((item) => (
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
                <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" />
              </Link>
            ))
          )}
        </CardContent>
      </Card>

      {/* Deterministic Rulebook R1-R10 */}
      <Card className="bg-surface">
        <CardHeader>
          <CardTitle className="text-base">Matriks Aturan Kepatuhan (R1–R10)</CardTitle>
          <CardDescription>
            Perhatikan bahwa <strong>R4 tidak dapat dikecualikan</strong> di gerbang mana pun.
          </CardDescription>
        </CardHeader>
        <CardContent className="divide-y divide-border">
          {COMPLIANCE_RULES.map((rule) => (
            <div
              key={rule.code}
              className="flex flex-col justify-between gap-2 py-3 sm:flex-row sm:items-center"
            >
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <Badge
                    variant={rule.exemptible ? 'neutral' : 'fail'}
                    className="px-2 py-0.5 text-xs"
                  >
                    {rule.code}
                  </Badge>
                  <span className="text-sm font-medium text-foreground">{rule.title}</span>
                </div>
                <p className="text-xs text-muted-foreground">{rule.policy}</p>
              </div>
              <div className="shrink-0">
                {rule.exemptible ? (
                  <span className="inline-flex items-center gap-1 text-xs text-warn">
                    <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                    Bisa G2 (tertulis)
                  </span>
                ) : rule.code === 'R4' ? (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-fail">
                    <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                    Tidak bisa dikecualikan
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-xs text-pass">
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    Ketat di kode
                  </span>
                )}
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
