'use client';

import { AlertCircle, Check, Clock, Loader2 } from 'lucide-react';

import type { AgenticPhaseItem, AgenticPhaseState } from '@/components/agent/extract-artifacts';

const STATE_STYLES: Readonly<
  Record<
    AgenticPhaseState,
    { readonly card: string; readonly badge: string; readonly title: string }
  >
> = {
  done: {
    card: 'bg-pass-surface/65 ring-1 ring-pass/20',
    badge: 'bg-pass text-primary-foreground',
    title: 'text-foreground',
  },
  active: {
    card: 'bg-primary-surface/90 ring-1 ring-primary/30',
    badge: 'bg-primary text-primary-foreground',
    title: 'text-foreground',
  },
  waiting: {
    card: 'bg-warn-surface/85 ring-1 ring-warn/30',
    badge: 'bg-warn text-primary-foreground',
    title: 'text-foreground',
  },
  error: {
    card: 'bg-fail-surface/85 ring-1 ring-fail/30',
    badge: 'bg-fail text-primary-foreground',
    title: 'text-fail',
  },
  upcoming: {
    card: 'bg-grouped/60',
    badge: 'bg-surface text-subtle ring-1 ring-border-strong',
    title: 'text-muted-foreground',
  },
};

function PhaseIcon({
  state,
  stepNumber,
}: {
  readonly state: AgenticPhaseState;
  readonly stepNumber: number;
}) {
  if (state === 'done') return <Check className="h-3.5 w-3.5 stroke-[2.5]" aria-hidden="true" />;
  if (state === 'active')
    return <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />;
  if (state === 'waiting') return <Clock className="h-3.5 w-3.5" aria-hidden="true" />;
  if (state === 'error') return <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />;
  return <span className="tabular text-[11px] font-semibold">{stepNumber}</span>;
}

export function AgenticPhaseBar({ phases }: { readonly phases: readonly AgenticPhaseItem[] }) {
  return (
    <section aria-label="Tahap kerja agen" className="apple-platter p-4 sm:p-5">
      <ol className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
        {phases.map((phase) => {
          const style = STATE_STYLES[phase.state];
          return (
            <li
              key={phase.id}
              aria-current={
                phase.state === 'active' || phase.state === 'waiting' ? 'step' : undefined
              }
              className={`flex items-center gap-3 rounded-2xl px-3.5 py-3 transition-all duration-200 ${style.card}`}
            >
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${style.badge}`}
              >
                <PhaseIcon state={phase.state} stepNumber={phase.stepNumber} />
              </span>
              <div className="min-w-0">
                <p
                  className={`truncate text-[13px] font-semibold tracking-[-0.01em] ${style.title}`}
                >
                  {phase.label}
                </p>
                <p className="truncate text-[11.5px] text-muted-foreground">{phase.caption}</p>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
