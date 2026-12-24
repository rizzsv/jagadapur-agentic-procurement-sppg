'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type * as React from 'react';

import { cn } from '@/lib/utils';

import {
  CONTROL_NAV_ITEMS,
  MOBILE_NAV_ITEMS,
  OPERATIONAL_NAV_ITEMS,
  type NavItem,
} from './nav-items';

interface SidebarNavGroupProps {
  readonly title: string;
  readonly items: readonly NavItem[];
  readonly pathname: string;
}

function SidebarNavGroup({ title, items, pathname }: SidebarNavGroupProps) {
  return (
    <div>
      <p className="px-2.5 pb-1.5 text-[11px] font-medium tracking-[0.04em] text-subtle uppercase">
        {title}
      </p>
      <nav aria-label={title} className="space-y-0.5">
        {items.map((item) => {
          const active = pathname.startsWith(item.matchPrefix);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] transition-colors',
                active
                  ? 'bg-foreground/[0.075] font-semibold text-foreground'
                  : 'font-medium text-foreground/75 hover:bg-foreground/[0.04] hover:text-foreground',
              )}
            >
              <Icon
                aria-hidden="true"
                className={cn(
                  'h-4 w-4 shrink-0',
                  active ? 'text-primary' : 'text-muted-foreground',
                )}
              />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

/**
 * Calm 2-pane macOS Sequoia shell: quiet left vibrancy sidebar + spacious
 * centered pure-white canvas (max-w-[920px]). Mobile uses a 4-tab frosted bar.
 */
export function AppShell({ children }: Readonly<{ children: React.ReactNode }>) {
  const pathname = usePathname();

  if (pathname === '/login') {
    return (
      <main className="flex min-h-[calc(100dvh-56px)] items-center justify-center bg-grouped/60 px-4 py-12 sm:px-6">
        <div className="w-full max-w-md">{children}</div>
      </main>
    );
  }

  return (
    <div className="flex min-h-[calc(100dvh-56px)] bg-surface">
      <aside
        aria-label="Navigasi utama"
        className="hidden w-56 shrink-0 flex-col border-r border-border bg-sidebar/85 px-3 py-5 backdrop-blur-2xl lg:flex"
      >
        <div className="space-y-6">
          <SidebarNavGroup title="Belanja" items={OPERATIONAL_NAV_ITEMS} pathname={pathname} />
          <SidebarNavGroup title="Pengawasan" items={CONTROL_NAV_ITEMS} pathname={pathname} />
        </div>
      </aside>

      <main className="animate-apple-rise min-w-0 flex-1 bg-surface px-5 pt-7 pb-24 sm:px-8 lg:px-10 lg:py-9">
        <div className="mx-auto max-w-[920px]">{children}</div>
      </main>

      <nav
        aria-label="Navigasi seluler"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/90 backdrop-blur-2xl lg:hidden"
      >
        <div className="mx-auto grid max-w-md grid-cols-4">
          {MOBILE_NAV_ITEMS.map((item) => {
            const active = pathname.startsWith(item.matchPrefix);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex flex-col items-center justify-center gap-0.5 py-2.5 text-[10.5px] font-medium',
                  active ? 'font-semibold text-primary' : 'text-muted-foreground',
                )}
              >
                <Icon className="h-4.5 w-4.5" aria-hidden="true" />
                <span>{item.shortLabel}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
