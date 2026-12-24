'use client';

import {
  formatRupiah,
  formatShortHash,
  formatWib,
  type ApprovalDetail,
  type ApprovalGate,
} from '@dapurjaga/shared';
import { AlertTriangle, ChevronDown, Clock, Fingerprint } from 'lucide-react';
import { useEffect, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { formatApprovalStatusLabel, formatVerdictLabel } from '@/lib/labels';

const GATE_CONSEQUENCE: Readonly<Record<ApprovalGate, string>> = {
  G1: 'Mengirim seluruh rancangan PO ke portal pemasok dan mengikat komitmen pagu periode.',
  G2: 'Mencatat pengecualian aturan secara tertulis dan memasukkannya otomatis ke laporan periode.',
  G3: 'Mengirim usulan retur atau pemotongan tagihan ke pemasok terkait.',
  G4: 'Menjadwalkan pembayaran ke rekening terverifikasi pemasok setelah Kepala SPPG + Mitra setuju.',
  G5: 'Mengunci laporan periode secara permanen; data tidak bisa diubah lagi sesudah dikunci.',
};

const WALLET_PASS_CLASS: Readonly<Record<ApprovalGate, string>> = {
  G1: 'wallet-pass-g1',
  G2: 'wallet-pass-g2',
  G3: 'wallet-pass-g3',
  G4: 'wallet-pass-g4',
  G5: 'wallet-pass-g5',
};

function formatRemainingTtl(expiresAtIso: string, nowMs: number): string {
  const diffSec = Math.floor((Date.parse(expiresAtIso) - nowMs) / 1000);
  if (Number.isNaN(diffSec) || diffSec <= 0) return 'Kedaluwarsa';
  const h = Math.floor(diffSec / 3600);
  const m = Math.floor((diffSec % 3600) / 60);
  const s = diffSec % 60;
  return `Sisa ${String(h)}j ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}d`;
}

export function WalletPassCard({ detail }: { readonly detail: ApprovalDetail }) {
  const isPending = detail.status === 'PENDING';
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!isPending) return;
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, [isPending]);

  return (
    <div className={`rounded-[24px] p-5 text-primary-foreground ${WALLET_PASS_CLASS[detail.gate]}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="rounded-full bg-surface/15 px-2.5 py-0.5 text-[11px] font-semibold tracking-wide uppercase backdrop-blur-md">
          GERBANG {detail.gate} · {formatApprovalStatusLabel(detail.status)}
        </span>
        <span
          className="inline-flex items-center gap-1 rounded-full bg-foreground/25 px-2.5 py-0.5 font-mono text-[11px]"
          title={`SHA-256 penuh: ${detail.payloadHash}`}
        >
          <Fingerprint className="h-3 w-3" aria-hidden="true" />
          {formatShortHash(detail.payloadHash)}
        </span>
      </div>
      <p className="mt-4 text-xs text-primary-foreground/75">Total Nilai Pengajuan</p>
      <p className="tabular mt-0.5 text-3xl font-bold tracking-[-0.03em]">
        {formatRupiah(detail.payload.grandTotalRupiah)}
      </p>
      <p className="mt-2 text-sm leading-snug font-medium text-primary-foreground/95">
        {detail.summary}
      </p>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-surface/15 pt-3 text-[11.5px] text-primary-foreground/80">
        <span>
          {detail.payload.orderCount} PO · Aturan v{detail.payload.ruleConfigVersion}
        </span>
        <span
          className="tabular inline-flex items-center gap-1"
          title={formatWib(detail.expiresAt)}
        >
          <Clock className="h-3 w-3" aria-hidden="true" />
          {isPending ? formatRemainingTtl(detail.expiresAt, nowMs) : formatWib(detail.expiresAt)}
        </span>
      </div>
    </div>
  );
}

export function ApprovalSummaryPanels({ detail }: { readonly detail: ApprovalDetail }) {
  return (
    <>
      <div className="rounded-2xl bg-surface p-4">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
            Alasan Agen
          </p>
          {detail.context.complianceVerdict ? (
            <Badge
              variant={
                detail.context.complianceVerdict === 'PASS'
                  ? 'pass'
                  : detail.context.complianceVerdict === 'BLOCKED'
                    ? 'fail'
                    : 'warn'
              }
              className="border-none px-2 py-0.5 text-[11px]"
            >
              R1–R10: {formatVerdictLabel(detail.context.complianceVerdict)}
            </Badge>
          ) : null}
        </div>
        <p className="mt-1.5 text-[13px] leading-relaxed text-foreground">{detail.agentReason}</p>
        {detail.context.failedRuleCodes.length > 0 ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {detail.context.failedRuleCodes.map((code) => (
              <Badge key={code} variant="fail" className="border-none px-2 py-0.5 text-[11px]">
                {code}
              </Badge>
            ))}
          </div>
        ) : null}
      </div>

      <div className="flex items-start gap-2.5 rounded-2xl bg-warn-surface px-4 py-3 text-xs text-foreground">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden="true" />
        <p>
          <strong>Akibat jika disetujui:</strong> {GATE_CONSEQUENCE[detail.gate]}
        </p>
      </div>
    </>
  );
}

export function PoBreakdownDetails({ detail }: { readonly detail: ApprovalDetail }) {
  return (
    <details className="overflow-hidden rounded-2xl bg-surface">
      <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 text-xs font-semibold text-foreground">
        <span>Rincian {detail.payload.orders.length} Rancangan PO</span>
        <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
      </summary>
      <div className="divide-y divide-border border-t border-border px-4 py-2 text-xs">
        {detail.payload.orders.map((order) => (
          <div key={order.poDraftId} className="py-2.5">
            <div className="flex items-center justify-between gap-2 font-semibold text-foreground">
              <span>
                {order.number} · {order.supplierName}
              </span>
              <span className="tabular">{formatRupiah(order.totalRupiah)}</span>
            </div>
            <ul className="mt-1 space-y-0.5 text-muted-foreground">
              {order.lines.map((line) => (
                <li key={line.lineId} className="flex justify-between gap-2">
                  <span className="truncate">
                    {line.listingName ?? line.ingredientCode} ({line.quantity} {line.unit})
                  </span>
                  <span className="tabular shrink-0">{formatRupiah(line.lineTotalRupiah)}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </details>
  );
}
