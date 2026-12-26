'use client';

import { formatRupiah, formatWibDate } from '@dapurjaga/shared';
import { ClipboardList, Loader2, Store } from 'lucide-react';

import type {
  ArtifactStatus,
  RequirementsArtifact,
  SourcingArtifact,
  WorkspaceArtifactsSnapshot,
} from '@/components/agent/extract-artifacts';
import {
  ComplianceArtifactCard,
  GateLoopArtifactCard,
} from '@/components/agent/workspace-compliance-cards';
import { Badge } from '@/components/ui/badge';

function StatusChip({
  status,
  readyLabel,
}: {
  readonly status: ArtifactStatus;
  readonly readyLabel: string;
}) {
  if (status === 'running') {
    return (
      <Badge variant="warn" className="gap-1 border-none px-2.5 py-0.5 text-[11px]">
        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
        Memproses
      </Badge>
    );
  }
  if (status === 'ready') {
    return (
      <Badge variant="pass" className="border-none px-2.5 py-0.5 text-[11px]">
        {readyLabel}
      </Badge>
    );
  }
  return (
    <Badge variant="neutral" className="border-none px-2.5 py-0.5 text-[11px]">
      Menunggu
    </Badge>
  );
}

function RequirementsCard({ data }: { readonly data: RequirementsArtifact }) {
  const readyLabel = data.itemCount !== null ? `${String(data.itemCount)} bahan` : 'Tercatat';
  return (
    <article className="apple-platter space-y-3.5 p-5">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <ClipboardList className="h-4 w-4 text-primary" aria-hidden="true" />
          <h3 className="text-sm font-semibold tracking-[-0.015em]">Kebutuhan Bahan</h3>
        </div>
        <StatusChip status={data.status} readyLabel={readyLabel} />
      </div>

      {data.serviceDates.length > 0 || data.stockItemCount !== null ? (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {data.serviceDates[0] ? (
            <span>
              Layanan{' '}
              <strong className="font-medium text-foreground">
                {formatWibDate(data.serviceDates[0])}
              </strong>
              {data.serviceDates.length > 1
                ? ` (+${String(data.serviceDates.length - 1)} hari)`
                : ''}
            </span>
          ) : null}
          {data.stockItemCount !== null ? (
            <span className="tabular">{data.stockItemCount} stok gudang dicek</span>
          ) : null}
        </div>
      ) : null}

      {data.highlights.length > 0 ? (
        <ul className="divide-y divide-border rounded-2xl bg-grouped/55 px-3.5 py-1">
          {data.highlights.map((item) => (
            <li key={item.code} className="flex items-center justify-between gap-3 py-2 text-xs">
              <span className="truncate font-medium text-foreground">{item.name}</span>
              <span className="tabular shrink-0 font-semibold text-primary">
                {item.quantity} {item.unit}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs leading-relaxed text-muted-foreground">
          {data.summaryFallback ??
            'Agen membaca menu, menghitung porsi, dan mengurangi stok dapur.'}
        </p>
      )}
    </article>
  );
}

function SourcingCard({ data }: { readonly data: SourcingArtifact }) {
  const readyLabel =
    data.poDraftCount !== null ? `${String(data.poDraftCount)} draf PO` : 'Tercatat';
  const hasStats =
    data.suppliersContacted !== null ||
    data.quotesCollected !== null ||
    data.allocatedSupplierCount !== null ||
    data.totalAmountRupiah !== null;

  return (
    <article className="apple-platter space-y-3.5 p-5">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <Store className="h-4 w-4 text-primary" aria-hidden="true" />
          <h3 className="text-sm font-semibold tracking-[-0.015em]">
            Penawaran &amp; Alokasi Pemasok
          </h3>
        </div>
        <StatusChip status={data.status} readyLabel={readyLabel} />
      </div>

      {hasStats ? (
        <dl className="grid grid-cols-2 gap-2.5">
          {data.suppliersContacted !== null ? (
            <div className="rounded-2xl bg-grouped/55 px-3.5 py-2.5">
              <dt className="text-[11px] text-muted-foreground">Pemasok dihubungi</dt>
              <dd className="tabular mt-0.5 text-sm font-semibold text-foreground">
                {data.suppliersContacted}
                {data.suppliersResponded !== null
                  ? ` (${String(data.suppliersResponded)} balas)`
                  : ''}
              </dd>
            </div>
          ) : null}
          {data.validOffers !== null || data.quotesCollected !== null ? (
            <div className="rounded-2xl bg-grouped/55 px-3.5 py-2.5">
              <dt className="text-[11px] text-muted-foreground">Penawaran masuk</dt>
              <dd className="tabular mt-0.5 text-sm font-semibold text-foreground">
                {data.validOffers ?? data.quotesCollected} penawaran
              </dd>
            </div>
          ) : null}
          {data.allocatedSupplierCount !== null ? (
            <div className="rounded-2xl bg-grouped/55 px-3.5 py-2.5">
              <dt className="text-[11px] text-muted-foreground">Pemasok terpilih</dt>
              <dd className="tabular mt-0.5 text-sm font-semibold text-foreground">
                {data.allocatedSupplierCount}
                {data.localSharePercent ? ` · Lokal ${data.localSharePercent}` : ''}
              </dd>
            </div>
          ) : null}
          {data.totalAmountRupiah !== null ? (
            <div className="rounded-2xl bg-grouped/55 px-3.5 py-2.5">
              <dt className="text-[11px] text-muted-foreground">Total draf PO</dt>
              <dd className="tabular mt-0.5 text-sm font-semibold text-primary">
                {formatRupiah(data.totalAmountRupiah)}
              </dd>
            </div>
          ) : null}
        </dl>
      ) : (
        <p className="text-xs leading-relaxed text-muted-foreground">
          {data.summaryFallback ?? 'Agen meminta penawaran harga dan menyusun draf PO per pemasok.'}
        </p>
      )}
    </article>
  );
}

export function WorkspaceArtifacts({
  artifacts,
  isDemo,
}: {
  readonly artifacts: WorkspaceArtifactsSnapshot;
  readonly isDemo: boolean;
}) {
  return (
    <section aria-labelledby="workspace-artifacts-heading" className="space-y-3">
      <div>
        <h2
          id="workspace-artifacts-heading"
          className="text-[15px] font-semibold tracking-[-0.015em]"
        >
          Hasil Kerja Agen di Database
        </h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Data operasional yang dihitung dan ditulis agen secara langsung di server.
        </p>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <RequirementsCard data={artifacts.requirements} />
        <SourcingCard data={artifacts.sourcing} />
        <ComplianceArtifactCard data={artifacts.compliance} />
        <GateLoopArtifactCard data={artifacts.gate} isDemo={isDemo} />
      </div>
    </section>
  );
}
