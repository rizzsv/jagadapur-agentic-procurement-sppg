import { formatRupiah, formatWibDate, type NextServiceDate } from '@dapurjaga/shared';
import { CalendarDays } from 'lucide-react';
import Link from 'next/link';

import { formatPortionGroupLabel } from '@/lib/labels';

interface NextServiceListProps {
  readonly nextServiceDate: NextServiceDate | null;
}

/**
 * Apple Inset Grouped Platter for the next service date portion breakdown.
 * Renders API-provided portion counts, per-portion ceilings, and day total
 * without client-side multiplication (FRONTEND.md §3.7).
 */
export function NextServiceList({ nextServiceDate }: NextServiceListProps) {
  return (
    <section aria-label="Jadwal layanan berikutnya" className="space-y-3">
      <div className="flex items-center justify-between gap-3 px-1">
        <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-foreground">
          Jadwal Layanan Berikutnya
        </h2>
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <CalendarDays className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          {nextServiceDate ? formatWibDate(nextServiceDate.serviceDate) : 'Periode selesai'}
        </span>
      </div>

      {nextServiceDate ? (
        <div className="apple-platter divide-y divide-border overflow-hidden">
          {nextServiceDate.groups.map((group) => (
            <div
              key={group.groupCode}
              className="flex items-center justify-between gap-4 px-6 py-4 text-sm"
            >
              <div>
                <p className="font-medium text-foreground">
                  {formatPortionGroupLabel(group.groupCode)}
                </p>
                <p className="tabular mt-0.5 text-xs text-muted-foreground">
                  {group.portions.toLocaleString('id-ID')} porsi
                </p>
              </div>
              <span className="tabular text-right font-semibold text-foreground">
                {formatRupiah(group.budgetPerPortionRupiah)}/porsi
              </span>
            </div>
          ))}
          <div className="flex items-center justify-between bg-grouped/45 px-6 py-4 text-sm">
            <span className="font-medium text-muted-foreground">
              Total {nextServiceDate.portionsTotal.toLocaleString('id-ID')} porsi
            </span>
            <span className="tabular text-right text-[15px] font-bold tracking-[-0.02em] text-primary">
              {formatRupiah(nextServiceDate.budgetRupiah)}
            </span>
          </div>
        </div>
      ) : (
        <div className="apple-platter flex flex-wrap items-center justify-between gap-3 px-6 py-5 text-sm text-muted-foreground">
          <p>Semua jadwal layanan periode ini sudah selesai. Lanjutkan ke laporan periode.</p>
          <Link
            href="/reports/active"
            className="text-xs font-semibold text-primary hover:underline"
          >
            Buka Laporan
          </Link>
        </div>
      )}
    </section>
  );
}
