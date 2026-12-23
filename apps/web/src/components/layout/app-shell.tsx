'use client';

import {
  AlertTriangle,
  Bot,
  CheckSquare,
  FileBarChart2,
  History,
  LayoutDashboard,
  PackageCheck,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type * as React from 'react';

import { cn } from '@/lib/utils';

interface NavItem {
  readonly href: string;
  readonly matchPrefix: string;
  readonly label: string;
  readonly shortLabel: string;
  readonly icon: React.ComponentType<{ readonly className?: string }>;
  readonly mobile?: boolean;
}

const NAV_ITEMS: readonly NavItem[] = [
  {
    href: '/dashboard',
    matchPrefix: '/dashboard',
    label: 'Ringkasan Periode',
    shortLabel: 'Ringkasan',
    icon: LayoutDashboard,
    mobile: true,
  },
  {
    href: '/runs/demo',
    matchPrefix: '/runs',
    label: 'Panel Agen AI',
    shortLabel: 'Agen',
    icon: Bot,
    mobile: true,
  },
  {
    href: '/approvals',
    matchPrefix: '/approvals',
    label: 'Persetujuan G1–G5',
    shortLabel: 'Gerbang',
    icon: CheckSquare,
    mobile: true,
  },
  {
    href: '/receipts',
    matchPrefix: '/receipts',
    label: 'Penerimaan & 3-Way',
    shortLabel: 'Terima',
    icon: PackageCheck,
  },
  {
    href: '/exceptions',
    matchPrefix: '/exceptions',
    label: 'Antrean Pengecualian',
    shortLabel: 'Selisih',
    icon: AlertTriangle,
  },
  {
    href: '/reports/active',
    matchPrefix: '/reports',
    label: 'Laporan Periode',
    shortLabel: 'Laporan',
    icon: FileBarChart2,
  },
  {
    href: '/audit/latest',
    matchPrefix: '/audit',
    label: 'Jejak Audit',
    shortLabel: 'Audit',
    icon: History,
    mobile: true,
  },
];

export function AppShell({ children }: Readonly<{ children: React.ReactNode }>) {
  const pathname = usePathname();
  const isAuthPage = pathname === '/login';

  if (isAuthPage) {
    return (
      <main className="mx-auto flex min-h-[calc(100dvh-61px)] max-w-4xl items-center justify-center px-4 py-10 sm:px-6">
        {children}
      </main>
    );
  }

  return (
    <div className="flex min-h-[calc(100dvh-61px)]">
      {/* Desktop macOS-vibrancy sidebar */}
      <aside
        aria-label="Navigasi utama"
        className="hidden w-60 shrink-0 border-r border-border bg-sidebar/80 px-3 py-5 backdrop-blur-xl lg:block"
      >
        <p className="mb-2 px-3 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
          Operasional SPPG
        </p>
        <nav className="space-y-1">
          {NAV_ITEMS.map((item) => {
            const active =
              pathname === item.href ||
              (item.matchPrefix !== '/' && pathname.startsWith(item.matchPrefix));
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                  active
                    ? 'bg-primary-surface text-primary'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="mt-8 rounded-xl border border-border bg-surface p-3.5 text-xs text-muted-foreground">
          <p className="font-semibold text-foreground">Prinsip Kendali</p>
          <p className="mt-1 leading-relaxed">
            Agen menyusun rencana &amp; memanggil tool. Kode mengecek R1–R10. Manusia menyetujui
            setiap aksi uang di G1–G5.
          </p>
        </div>
      </aside>

      {/* Main pure-white / warm-canvas content */}
      <main className="min-w-0 flex-1 px-4 pt-6 pb-24 sm:px-6 lg:px-8 lg:pb-10">
        <div className="mx-auto max-w-5xl">{children}</div>
      </main>

      {/* Mobile bottom tab bar (360px ready) */}
      <nav
        aria-label="Navigasi seluler"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/95 backdrop-blur-xl lg:hidden"
      >
        <div className="mx-auto grid max-w-md grid-cols-4">
          {NAV_ITEMS.filter((item) => item.mobile).map((item) => {
            const active = pathname.startsWith(item.matchPrefix);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex flex-col items-center justify-center gap-1 py-2.5 text-[11px] font-medium',
                  active ? 'text-primary' : 'text-muted-foreground',
                )}
              >
                <Icon className="h-4 w-4" />
                <span>{item.shortLabel}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
