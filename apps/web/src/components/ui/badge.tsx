import { cva, type VariantProps } from 'class-variance-authority';
import type * as React from 'react';

import { cn } from '@/lib/utils';

/**
 * Calm status pill aligned with FRONTEND.md §6 vocabulary:
 * pass (green), warn (amber), fail (red), neutral (warm grey).
 */
const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11.5px] leading-5 font-medium tracking-[-0.01em] whitespace-nowrap',
  {
    variants: {
      variant: {
        neutral: 'border-border bg-grouped text-muted-foreground',
        pass: 'border-pass/20 bg-pass-surface text-pass',
        warn: 'border-warn/20 bg-warn-surface text-warn',
        fail: 'border-fail/20 bg-fail-surface text-fail',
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
