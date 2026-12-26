import { formatRupiah, type DashboardBudget } from '@dapurjaga/shared';

import { Badge } from '@/components/ui/badge';

interface BudgetSummaryProps {
  readonly budget: DashboardBudget;
}

function parsePositiveMagnitude(digits: string): number {
  const value = Number(digits);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Purely presentational CSS bar widths for the visual utilization bar.
 * Never computes or displays any rupiah figure or total (FRONTEND.md §3.7).
 */
function getBarSegments(budget: DashboardBudget): {
  readonly committedWidth: number;
  readonly draftedWidth: number;
} {
  const total = parsePositiveMagnitude(budget.budgetTotalRupiah);
  if (total <= 0) return { committedWidth: 0, draftedWidth: 0 };
  const committed = parsePositiveMagnitude(budget.committedRupiah);
  const drafted = parsePositiveMagnitude(budget.draftedRupiah);
  const committedWidth = Math.min(100, Math.round((committed / total) * 100));
  const draftedWidth = Math.min(100 - committedWidth, Math.round((drafted / total) * 100));
  return { committedWidth, draftedWidth };
}

/**
 * Apple Card-inspired hero budget platter.
 * Displays exact API rupiah strings only — zero money math in UI (FRONTEND.md §3.7).
 */
export function BudgetSummary({ budget }: BudgetSummaryProps) {
  const remainingIsNegative = budget.remainingRupiah.startsWith('-');
  const { committedWidth, draftedWidth } = getBarSegments(budget);

  return (
    <section aria-label="Ringkasan pagu periode" className="apple-platter space-y-6 p-6 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium tracking-[-0.01em] text-muted-foreground">
            Sisa Pagu Periode 10 Hari
          </p>
          <p
            className={`tabular mt-1.5 text-[34px] leading-[1.06] font-bold tracking-[-0.04em] sm:text-[44px] ${
              remainingIsNegative ? 'text-fail' : 'text-foreground'
            }`}
          >
            {formatRupiah(budget.remainingRupiah)}
          </p>
        </div>
        <Badge variant={remainingIsNegative ? 'fail' : 'pass'} className="border-none px-3 py-1">
          {remainingIsNegative ? 'Melebihi pagu' : 'Dana aman'}
        </Badge>
      </div>

      <div className="space-y-2.5">
        <div
          role="img"
          aria-label="Visualisasi pemakaian pagu periode"
          className="flex h-2 w-full overflow-hidden rounded-full bg-grouped"
        >
          {committedWidth > 0 ? (
            <span
              className={`h-full rounded-l-full transition-all duration-300 ${
                remainingIsNegative ? 'bg-fail' : 'bg-primary'
              }`}
              style={{ width: `${String(committedWidth)}%` }}
            />
          ) : null}
          {draftedWidth > 0 ? (
            <span
              className="h-full bg-warn/80 transition-all duration-300"
              style={{ width: `${String(draftedWidth)}%` }}
            />
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[11.5px] text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span
              className={`h-2 w-2 rounded-full ${remainingIsNegative ? 'bg-fail' : 'bg-primary'}`}
              aria-hidden="true"
            />
            Sudah disetujui
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-warn/80" aria-hidden="true" />
            Menunggu persetujuan
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="h-2 w-2 rounded-full bg-grouped ring-1 ring-border-strong"
              aria-hidden="true"
            />
            Sisa tersedia
          </span>
        </div>
      </div>

      <dl className="grid grid-cols-1 divide-y divide-border border-t border-border pt-1 sm:grid-cols-3 sm:divide-x sm:divide-y-0 sm:pt-5">
        <div className="py-3 sm:py-0 sm:pr-6">
          <dt className="text-xs text-muted-foreground">Total Pagu</dt>
          <dd className="tabular mt-1 text-[17px] font-semibold tracking-[-0.02em] text-foreground">
            {formatRupiah(budget.budgetTotalRupiah)}
          </dd>
        </div>
        <div className="py-3 sm:px-6 sm:py-0">
          <dt className="text-xs text-muted-foreground">Sudah Disetujui</dt>
          <dd className="tabular mt-1 text-[17px] font-semibold tracking-[-0.02em] text-foreground">
            {formatRupiah(budget.committedRupiah)}
          </dd>
        </div>
        <div className="py-3 sm:py-0 sm:pl-6">
          <dt className="text-xs text-muted-foreground">Menunggu Persetujuan</dt>
          <dd className="tabular mt-1 text-[17px] font-semibold tracking-[-0.02em] text-warn">
            {formatRupiah(budget.draftedRupiah)}
          </dd>
        </div>
      </dl>
    </section>
  );
}
