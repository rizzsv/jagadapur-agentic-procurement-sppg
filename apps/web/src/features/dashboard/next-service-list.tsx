import { formatRupiah, formatWibDate, type NextServiceDate } from '@dapurjaga/shared';
import { CalendarDays } from 'lucide-react';

import { formatPortionGroupLabel } from '@/lib/labels';

interface NextServiceListProps {
  readonly nextServiceDate: NextServiceDate | null;
}

/**
 * Next service date portion breakdown. Displays API-provided portion counts,
 * per-portion ceilings, and day total without client-side multiplication
 * (FRONTEND.md §3.7).
 */
export function NextServiceList({ nextServiceDate }: NextServiceListProps) {
  return (
    <section aria-label="Jadwal layanan berikutnya" className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-foreground">
          Jadwal Layanan Berikutnya
        </h2>
        <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
          <CalendarDays className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          {nextServiceDate ? formatWibDate(nextServiceDate.serviceDate) : 'Selesai'}
        </span>
      </div>

      {nextServiceDate ? (
        <div className="border-t border-border">
          {nextServiceDate.groups.map((group) => (
            <div
              key={group.groupCode}
              className="flex items-center justify-between gap-4 border-b border-border/60 py-3 text-sm"
            >
              <div>
                <p className="font-medium text-foreground">
                  {formatPortionGroupLabel(group.groupCode)}
                </p>
                <p className="tabular text-xs text-muted-foreground">
                  {group.portions.toLocaleString('id-ID')} porsi
                </p>
              </div>
              <span className="tabular text-right font-semibold text-foreground">
                {formatRupiah(group.budgetPerPortionRupiah)}/porsi
              </span>
            </div>
          ))}
          <div className="flex items-center justify-between py-3 text-sm">
            <span className="font-medium text-muted-foreground">
              Total {nextServiceDate.portionsTotal.toLocaleString('id-ID')} porsi
            </span>
            <span className="tabular text-right font-bold text-primary">
              {formatRupiah(nextServiceDate.budgetRupiah)}
            </span>
          </div>
        </div>
      ) : (
        <p className="rounded-2xl bg-grouped p-4 text-sm text-muted-foreground">
          Tidak ada hari layanan tersisa pada periode ini. Lanjutkan ke penutupan laporan G5.
        </p>
      )}
    </section>
  );
}
