'use client';

import { ArrowRight, PackageCheck, RefreshCw, ShieldCheck } from 'lucide-react';
import Link from 'next/link';

import type { ComplianceArtifact, GateArtifact } from '@/components/agent/extract-artifacts';
import { formatGateTitle } from '@/components/agent/tool-labels';
import { Badge } from '@/components/ui/badge';
import { ROLE_LABELS } from '@/lib/auth';
import { formatVerdictLabel } from '@/lib/labels';

export function ComplianceArtifactCard({ data }: { readonly data: ComplianceArtifact }) {
  const verdictLabel = data.verdict ? formatVerdictLabel(data.verdict) : 'Menunggu';
  return (
    <article className="apple-platter space-y-3 p-5">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
          <h3 className="text-sm font-semibold tracking-[-0.015em]">Verifikasi Aturan Belanja</h3>
        </div>
        <Badge
          variant={data.level ?? (data.status === 'running' ? 'warn' : 'neutral')}
          className="border-none px-2.5 py-0.5 text-[11px]"
        >
          {data.status === 'running' ? 'Memeriksa' : verdictLabel}
        </Badge>
      </div>

      {data.autoRecovered ? (
        <div className="inline-flex items-center gap-1.5 rounded-full bg-pass-surface px-3 py-1 text-[11.5px] font-medium text-pass">
          <RefreshCw className="h-3 w-3" aria-hidden="true" />
          Agen otomatis menyesuaikan aturan
        </div>
      ) : null}

      {data.failedRuleCodes.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {data.failedRuleCodes.map((code) => (
            <Badge
              key={code}
              variant="warn"
              className="border-none px-2 py-0.5 font-mono text-[11px]"
            >
              {code}
            </Badge>
          ))}
        </div>
      ) : null}

      <p className="text-xs leading-relaxed text-muted-foreground">
        {data.checkedCount !== null
          ? `${String(data.checkedCount)} pemeriksaan aturan selesai dijalankan atas draf PO.`
          : (data.summaryFallback ??
            'Seluruh draf pesanan diverifikasi terhadap batas harga, pagu, dan barang terlarang.')}
      </p>
    </article>
  );
}

export function GateLoopArtifactCard({
  data,
  isDemo,
}: {
  readonly data: GateArtifact;
  readonly isDemo: boolean;
}) {
  const badgeVariant =
    data.status === 'approved'
      ? 'pass'
      : data.status === 'rejected'
        ? 'fail'
        : data.status === 'waiting'
          ? 'warn'
          : 'neutral';
  const badgeLabel =
    data.status === 'approved'
      ? 'Disetujui'
      : data.status === 'rejected'
        ? 'Ditolak'
        : data.status === 'waiting'
          ? 'Menunggu izin'
          : 'Belum dibuka';

  return (
    <article className="apple-platter space-y-3 p-5">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <PackageCheck className="h-4 w-4 text-primary" aria-hidden="true" />
          <h3 className="text-sm font-semibold tracking-[-0.015em]">
            {data.gate ? formatGateTitle(data.gate) : 'Siklus Gerbang Manusia'}
          </h3>
        </div>
        <Badge variant={badgeVariant} className="border-none px-2.5 py-0.5 text-[11px]">
          {badgeLabel}
        </Badge>
      </div>

      {data.summary ? (
        <p className="text-[13px] font-medium text-foreground">{data.summary}</p>
      ) : null}

      {data.requiredRoles.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          Penyetuju:{' '}
          <strong className="font-medium text-foreground">
            {data.requiredRoles.map((r) => ROLE_LABELS[r]).join(' & ')}
          </strong>
        </p>
      ) : null}

      <p className="rounded-2xl bg-grouped/60 px-3.5 py-2.5 text-xs leading-relaxed text-muted-foreground">
        {data.nextActionHint}
      </p>

      {data.status === 'waiting' && data.approvalId ? (
        <Link
          href={isDemo ? '/approvals' : `/approvals/${data.approvalId}`}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline"
        >
          Tinjau kartu persetujuan
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      ) : null}
    </article>
  );
}
