'use client';

import { Calendar, ChevronDown, X } from 'lucide-react';
import { useId } from 'react';

const MAX_CONSTRAINT_LENGTH = 360;

const QUICK_CONSTRAINTS: readonly string[] = [
  'Prioritaskan pemasok lokal',
  'Utamakan habiskan stok gudang lebih dulu',
];

export interface MissionOptionsProps {
  readonly serviceDate: string;
  readonly constraint: string;
  readonly periodStartDate: string;
  readonly periodEndDate: string;
  readonly submitting: boolean;
  readonly onServiceDateChange: (value: string) => void;
  readonly onConstraintChange: (value: string) => void;
  readonly onSubmit: () => void;
}

export function MissionOptions({
  serviceDate,
  constraint,
  periodStartDate,
  periodEndDate,
  submitting,
  onServiceDateChange,
  onConstraintChange,
  onSubmit,
}: MissionOptionsProps) {
  const dateId = useId();
  const constraintId = useId();

  return (
    <details className="group border-t border-border pt-3.5">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground">
        <span>Tambah arahan khusus (opsional)</span>
        <ChevronDown
          className="h-3.5 w-3.5 transition-transform group-open:rotate-180"
          aria-hidden="true"
        />
      </summary>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
        className="mt-3.5 space-y-3 rounded-2xl bg-grouped/50 p-4"
      >
        <div className="grid gap-3 sm:grid-cols-12">
          <div className="space-y-1 sm:col-span-4">
            <label
              htmlFor={dateId}
              className="block text-[11.5px] font-medium text-muted-foreground"
            >
              Tanggal layanan
            </label>
            <div className="flex items-center gap-1.5 rounded-xl bg-surface px-3 py-2 ring-1 ring-border">
              <Calendar className="h-3.5 w-3.5 shrink-0 text-subtle" aria-hidden="true" />
              <input
                id={dateId}
                type="date"
                value={serviceDate}
                min={periodStartDate}
                max={periodEndDate}
                disabled={submitting}
                onChange={(event) => {
                  onServiceDateChange(event.target.value);
                }}
                className="tabular w-full cursor-pointer bg-transparent text-xs font-medium text-foreground focus:outline-none disabled:opacity-60"
              />
              {serviceDate.length > 0 && !submitting ? (
                <button
                  type="button"
                  onClick={() => {
                    onServiceDateChange('');
                  }}
                  aria-label="Hapus tanggal layanan"
                  className="inline-flex h-5 w-5 items-center justify-center rounded-full text-subtle hover:bg-grouped hover:text-foreground"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </div>

          <div className="space-y-1 sm:col-span-8">
            <label
              htmlFor={constraintId}
              className="block text-[11.5px] font-medium text-muted-foreground"
            >
              Catatan operasional untuk agen
            </label>
            <input
              id={constraintId}
              type="text"
              value={constraint}
              maxLength={MAX_CONSTRAINT_LENGTH}
              disabled={submitting}
              autoComplete="off"
              placeholder="Mis. Prioritaskan pemasok lokal"
              onChange={(event) => {
                onConstraintChange(event.target.value);
              }}
              className="w-full rounded-xl bg-surface px-3.5 py-2 text-xs text-foreground ring-1 ring-border placeholder:text-subtle focus:ring-2 focus:ring-primary/30 focus:outline-none disabled:opacity-60"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {QUICK_CONSTRAINTS.map((item) => (
            <button
              key={item}
              type="button"
              disabled={submitting}
              onClick={() => {
                onConstraintChange(item);
              }}
              className="cursor-pointer rounded-full bg-surface px-3 py-1 text-[11px] font-medium text-muted-foreground ring-1 ring-border transition-colors hover:text-foreground"
            >
              {item}
            </button>
          ))}
        </div>
      </form>
    </details>
  );
}
