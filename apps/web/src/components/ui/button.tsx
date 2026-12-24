import { cva, type VariantProps } from 'class-variance-authority';
import type * as React from 'react';

import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 rounded-full text-sm font-medium tracking-[-0.01em] transition-all duration-150 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-45 cursor-pointer whitespace-nowrap',
  {
    variants: {
      variant: {
        primary: 'bg-primary text-primary-foreground hover:bg-primary/90 shadow-xs',
        dark: 'bg-foreground text-surface hover:bg-foreground/90 shadow-xs',
        secondary: 'border border-border bg-grouped/80 text-foreground hover:bg-foreground/[0.07]',
        ghost: 'text-muted-foreground hover:bg-foreground/[0.045] hover:text-foreground',
        danger: 'bg-fail text-primary-foreground hover:bg-fail/90 shadow-xs',
        'danger-outline': 'border border-fail/20 bg-fail-surface text-fail hover:bg-fail/15',
      },
      size: {
        sm: 'h-8 px-3.5 text-xs',
        md: 'h-9 px-4 text-[13px]',
        lg: 'h-11 px-5 text-sm',
      },
    },
    defaultVariants: {
      variant: 'primary',
      size: 'md',
    },
  },
);

type ButtonProps = React.ComponentProps<'button'> & VariantProps<typeof buttonVariants>;

function Button({ className, variant, size, type = 'button', ...props }: ButtonProps) {
  return (
    <button
      type={type}
      data-slot="button"
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}

export { Button, buttonVariants };
export type { ButtonProps };
