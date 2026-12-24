'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useSyncExternalStore } from 'react';
import type * as React from 'react';

import { getSession, subscribeSession } from '@/lib/auth';
import { cn } from '@/lib/utils';

import { InspectorPanel } from './inspector-panel';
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
      <p className="px-2.5 pb-1.5 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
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
                  ? 'bg-foreground/[0.08] font-semibold text-foreground'
                  : 'font-medium text-foreground/80 hover:bg-foreground/[0.045]',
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

export function AppShell({ children }: Readonly<{ children: React.ReactNode }>) {
  const pathname = usePathname();
  const session = useSyncExternalStore(subscribeSession, getSession, getServerSnapshot);

  if (pathname === '/login') {
    return (
      <main className="flex min-h-[calc(100dvh-56px)] items-center justify-center bg-grouped px-4 py-10 sm:px-6">
        <div className="w-full max-w-3xl">{children}</div>
      </main>
    );
  }

  return (
    <div className="flex min-h-[calc(100dvh-56px)] bg-surface">
      {/* Left macOS Vibrancy Sidebar */}
      <aside
        aria-label="Navigasi utama"
        className="hidden w-60 shrink-0 flex-col justify-between border-r border-border bg-sidebar/85 px-3 py-4 backdrop-blur-2xl lg:flex"
      >
        <div className="space-y-5">
          <SidebarNavGroup title="Operasional" items={OPERATIONAL_NAV_ITEMS} pathname={pathname} />
          <SidebarNavGroup title="Kendali & Audit" items={CONTROL_NAV_ITEMS} pathname={pathname} />
        </div>

        <div className="rounded-xl border border-border bg-surface/90 p-3 text-[11.5px] leading-relaxed text-muted-foreground">
          <p className="font-semibold text-foreground">LLM · Kode · Manusia</p>
          <p className="mt-0.5">
            Agen merencanakan, kode mengecek R1–R10, manusia menyetujui uang di G1–G5.
          </p>
        </div>
      </aside>

      {/* Center Pure White Editorial Canvas */}
      <main className="animate-apple-rise min-w-0 flex-1 bg-surface px-4 pt-6 pb-24 sm:px-7 lg:px-9 lg:pb-12">
        <div className="mx-auto max-w-4xl">{children}</div>
      </main>

      {/* Right macOS Inspector Panel (xl+) */}
      <InspectorPanel activeRole={session?.user.role ?? null} />

      {/* Mobile iOS-Style Frosted Tab Bar (360px ready) */}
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
                  'flex flex-col items-center justify-center gap-0.5 py-2.5 text-[10.5px] font-semibold',
                  active ? 'text-primary' : 'text-muted-foreground',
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
