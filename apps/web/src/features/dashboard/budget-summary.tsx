import { formatRupiah, type DashboardBudget } from '@dapurjaga/shared';

import { Badge } from '@/components/ui/badge';

interface BudgetSummaryProps {
  readonly budget: DashboardBudget;
}

/**
 * Period budget overview. All figures come straight from the API as rupiah
 * bigint strings — no arithmetic is performed in the UI (FRONTEND.md §3.7).
 */
export function BudgetSummary({ budget }: BudgetSummaryProps) {
  const remainingIsNegative = budget.remainingRupiah.startsWith('-');

  return (
    <section aria-label="Ringkasan pagu periode" className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-muted-foreground">
            Sisa Pagu Bahan Periode 10 Hari
          </p>
          <p
            className={`tabular mt-1 text-4xl font-bold tracking-[-0.04em] sm:text-[42px] ${
              remainingIsNegative ? 'text-fail' : 'text-foreground'
            }`}
          >
            {formatRupiah(budget.remainingRupiah)}
          </p>
        </div>
        <Badge variant={remainingIsNegative ? 'fail' : 'pass'} className="border-none">
          {remainingIsNegative ? 'Melebihi Pagu' : 'Dalam Batas Pagu'}
        </Badge>
      </div>

      <dl className="grid grid-cols-1 gap-3 rounded-2xl bg-grouped p-4 sm:grid-cols-3">
        <div>
          <dt className="text-[11.5px] font-medium text-muted-foreground">Total Pagu</dt>
          <dd className="tabular mt-0.5 text-base font-semibold text-foreground">
            {formatRupiah(budget.budgetTotalRupiah)}
          </dd>
        </div>
        <div>
          <dt className="text-[11.5px] font-medium text-muted-foreground">Komitmen Disetujui</dt>
          <dd className="tabular mt-0.5 text-base font-semibold text-foreground">
            {formatRupiah(budget.committedRupiah)}
          </dd>
        </div>
        <div>
          <dt className="text-[11.5px] font-medium text-muted-foreground">
            Draf Agen (Menunggu G1)
          </dt>
          <dd className="tabular mt-0.5 text-base font-semibold text-warn">
            {formatRupiah(budget.draftedRupiah)}
          </dd>
        </div>
      </dl>
    </section>
  );
}
