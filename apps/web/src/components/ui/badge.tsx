import { cva, type VariantProps } from 'class-variance-authority';
import type * as React from 'react';

import { cn } from '@/lib/utils';

/**
 * Status badge. The variants are the status vocabulary of FRONTEND.md §6:
 * green passed or approved, amber waiting or warning, red failed or rejected,
 * grey neutral. Using the same words everywhere keeps the UI legible at a
 * glance across the dashboard, the step panel and the approval cards.
 */
const badgeVariants = cva(
  'inline-flex items-center rounded-full border px-3 py-1 text-sm font-medium whitespace-nowrap',
  {
    variants: {
      variant: {
        neutral: 'border-border bg-muted text-muted-foreground',
        pass: 'border-pass/30 bg-pass-surface text-pass',
        warn: 'border-warn/30 bg-warn-surface text-warn',
        fail: 'border-fail/30 bg-fail-surface text-fail',
      },
    },
    defaultVariants: {
      variant: 'neutral',
    },
  },
);

type BadgeProps = React.ComponentProps<'span'> & VariantProps<typeof badgeVariants>;

function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <span data-slot="badge" className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}

export { Badge, badgeVariants };
export type { BadgeProps };
