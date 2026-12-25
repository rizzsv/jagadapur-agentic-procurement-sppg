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

import { formatGateTitle } from '@/components/agent/tool-labels';

import { headlineFor, ruleConfigVersionOf } from './payload-headline';
import { Badge } from '@/components/ui/badge';
import { formatApprovalStatusLabel, formatVerdictLabel } from '@/lib/labels';

const GATE_CONSEQUENCE: Readonly<Record<ApprovalGate, string>> = {
  G1: 'Mengirim seluruh draf pesanan ke pemasok dan mengikat anggaran periode berjalan.',
  G2: 'Mencatat pengecualian aturan secara tertulis dan menampilkannya di laporan periode.',
  G3: 'Mengirim usulan retur atau penyesuaian tagihan ke pemasok terkait.',
  G4: 'Menjadwalkan pembayaran ke rekening pemasok setelah Kepala SPPG dan Mitra menyetujui.',
  G5: 'Mengunci laporan periode secara permanen sehingga data tidak dapat diubah lagi.',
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
  const headline = headlineFor(detail.payload);
  const headlineCaption = detail.gate === 'G2' ? 'Pengecualian Diajukan' : 'Total Nilai Pengajuan';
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
    <div
      className={`rounded-[22px] p-5 text-primary-foreground ring-1 ring-surface/20 ring-inset ${WALLET_PASS_CLASS[detail.gate]}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="text-xs font-semibold tracking-[-0.01em]">
            {formatGateTitle(detail.gate)}
          </span>
          <span className="rounded-full bg-surface/15 px-2 py-0.5 font-mono text-[10.5px] font-semibold">
            {detail.gate}
          </span>
          <span className="rounded-full bg-surface/15 px-2 py-0.5 text-[10.5px] font-medium">
            {formatApprovalStatusLabel(detail.status)}
          </span>
        </div>
        <span
          className="inline-flex items-center gap-1 rounded-full bg-foreground/25 px-2.5 py-0.5 font-mono text-[11px]"
          title={`Kode verifikasi penuh: ${detail.payloadHash}`}
        >
          <Fingerprint className="h-3 w-3" aria-hidden="true" />
          {formatShortHash(detail.payloadHash)}
        </span>
      </div>

      <p className="mt-5 text-xs text-primary-foreground/75">{headlineCaption}</p>
      {headline.amountRupiah !== null ? (
        <p className="tabular mt-0.5 text-[30px] leading-tight font-bold tracking-[-0.035em] sm:text-[32px]">
          {formatRupiah(headline.amountRupiah)}
        </p>
      ) : null}
      <p className="mt-2 text-sm leading-snug font-medium text-primary-foreground/95">
        {detail.summary}
      </p>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-surface/15 pt-3 text-[11.5px] text-primary-foreground/80">
        <span>
          {headline.countLabel !== null ? `${headline.countLabel} · ` : ''}Aturan v
          {ruleConfigVersionOf(detail.payload)}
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
  const verdict = detail.context.complianceVerdict;
  const verdictVariant = verdict === 'PASS' ? 'pass' : verdict === 'BLOCKED' ? 'fail' : 'warn';

  return (
    <div className="apple-platter divide-y divide-border overflow-hidden">
      <div className="flex items-start gap-2.5 bg-warn-surface/45 px-5 py-3.5 text-xs leading-relaxed text-foreground">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden="true" />
        <p>
          <strong className="font-semibold">Akibat jika disetujui:</strong>{' '}
          {GATE_CONSEQUENCE[detail.gate]}
        </p>
      </div>

      <div className="px-5 py-4">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
            Catatan Asisten
          </p>
          {verdict ? (
            <Badge variant={verdictVariant} className="border-none px-2 py-0.5 text-[11px]">
              {formatVerdictLabel(verdict)}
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
    </div>
  );
}

export function PoBreakdownDetails({ detail }: { readonly detail: ApprovalDetail }) {
  // Only G1's payload carries orders. A G2 approval has findings instead, and
  // an empty breakdown would read as "no orders" rather than "not this gate".
  if (detail.payload.gate !== 'G1') {
    return null;
  }
  const orders = detail.payload.orders;
  return (
    <details className="apple-platter group overflow-hidden">
      <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-4 text-xs font-semibold text-foreground transition-colors hover:bg-grouped/50">
        <span>Rincian {orders.length} Pesanan</span>
        <ChevronDown
          className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180"
          aria-hidden="true"
        />
      </summary>
      <div className="divide-y divide-border border-t border-border px-5 py-1 text-xs">
        {orders.map((order) => (
          <div key={order.poDraftId} className="py-3">
            <div className="flex items-center justify-between gap-2 font-semibold text-foreground">
              <span className="truncate">
                {order.supplierName} ·{' '}
                <span className="font-normal text-subtle">{order.number}</span>
              </span>
              <span className="tabular shrink-0">{formatRupiah(order.totalRupiah)}</span>
            </div>
            <ul className="mt-1.5 space-y-1 text-muted-foreground">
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
