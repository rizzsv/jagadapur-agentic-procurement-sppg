'use client';

import { APP_DISPLAY_NAME } from '@dapurjaga/shared';
import { ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useSyncExternalStore } from 'react';
import type * as React from 'react';

import { getSession, subscribeSession } from '@/lib/auth';
import { cn } from '@/lib/utils';

import { AppHeader } from './app-header';
import {
  CONTROL_NAV_ITEMS,
  MOBILE_NAV_ITEMS,
  OPERATIONAL_NAV_ITEMS,
  type NavItem,
} from './nav-items';

function getServerSnapshot(): null {
  return null;
}

interface SidebarNavGroupProps {
  readonly title: string;
  readonly items: readonly NavItem[];
  readonly pathname: string;
}

function SidebarNavGroup({ title, items, pathname }: SidebarNavGroupProps) {
  return (
    <div>
      <p className="px-3 pb-1.5 text-[11px] font-semibold tracking-[0.04em] text-subtle uppercase">
        {title}
      </p>
      <nav aria-label={title} className="space-y-1">
        {items.map((item) => {
          const active = pathname.startsWith(item.matchPrefix);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13.5px] tracking-[-0.01em] transition-all duration-150',
                active
                  ? 'apple-sidebar-active font-semibold text-foreground'
                  : 'font-medium text-foreground/70 hover:bg-foreground/[0.045] hover:text-foreground',
              )}
            >
              <Icon
                aria-hidden="true"
                className={cn(
                  'h-4 w-4 shrink-0 transition-colors',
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
 * Full-height macOS Sequoia 2-pane shell: frosted left vibrancy sidebar from
 * viewport top + floating translucent toolbar over warm-cool pearl canvas.
 */
export function AppShell({ children }: Readonly<{ children: React.ReactNode }>) {
  const pathname = usePathname();
  const session = useSyncExternalStore(subscribeSession, getSession, getServerSnapshot);

  if (pathname === '/login') {
    return (
      <div className="flex min-h-dvh flex-col">
        <AppHeader showBrandOnDesktop />
        <main className="animate-apple-rise flex flex-1 items-center justify-center px-4 py-10 sm:px-6">
          <div className="w-full max-w-[440px]">{children}</div>
        </main>
      </div>
    );
  }

  return (
    <div className="flex min-h-dvh">
      <aside
        aria-label="Navigasi utama"
        className="apple-sidebar sticky top-0 hidden h-dvh w-60 shrink-0 flex-col px-3.5 py-5 lg:flex"
      >
        <Link
          href="/dashboard"
          className="mb-7 flex items-center gap-3 rounded-xl px-2 py-1 transition-opacity hover:opacity-90"
        >
          <span className="apple-app-icon flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] text-primary-foreground">
            <ShieldCheck className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-[15px] leading-tight font-semibold tracking-[-0.02em] text-foreground">
              {APP_DISPLAY_NAME}
            </p>
            <p className="truncate text-[11.5px] leading-tight text-muted-foreground">
              {session?.sppgName ?? 'Dapur SPPG'}
            </p>
          </div>
        </Link>

        <div className="space-y-6 overflow-y-auto">
          <SidebarNavGroup title="Belanja" items={OPERATIONAL_NAV_ITEMS} pathname={pathname} />
          <SidebarNavGroup title="Pengawasan" items={CONTROL_NAV_ITEMS} pathname={pathname} />
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <AppHeader />

        <main className="animate-apple-rise min-w-0 flex-1 px-5 pt-4 pb-24 sm:px-8 lg:px-10 lg:pt-6 lg:pb-12">
          <div className="mx-auto max-w-[920px]">{children}</div>
        </main>
      </div>

      <nav
        aria-label="Navigasi seluler"
        className="apple-glass fixed inset-x-0 bottom-0 z-30 border-t border-border lg:hidden"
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
                  'flex flex-col items-center justify-center gap-0.5 py-2.5 text-[10.5px] font-medium transition-colors',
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
