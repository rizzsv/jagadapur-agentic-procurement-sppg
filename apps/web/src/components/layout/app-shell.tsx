'use client';

import type { UserRole } from '@dapurjaga/shared';
import {
  AlertTriangle,
  Bot,
  CheckSquare,
  FileBarChart2,
  Fingerprint,
  History,
  LayoutDashboard,
  Lock,
  PackageCheck,
  ShieldCheck,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState, useSyncExternalStore } from 'react';
import type * as React from 'react';

import { demoLogin } from '@/lib/api';
import { DEMO_PERSONAS, getSession, ROLE_LABELS, setSession, subscribeSession } from '@/lib/auth';
import { cn } from '@/lib/utils';

function getServerSnapshot(): null {
  return null;
}

interface NavItem {
  readonly href: string;
  readonly matchPrefix: string;
  readonly label: string;
  readonly shortLabel: string;
  readonly group: 'operasional' | 'kendali';
  readonly icon: React.ComponentType<{ readonly className?: string }>;
  readonly mobile?: boolean;
}

const NAV_ITEMS: readonly NavItem[] = [
  {
    href: '/dashboard',
    matchPrefix: '/dashboard',
    label: 'Ringkasan Periode',
    shortLabel: 'Ringkasan',
    group: 'operasional',
    icon: LayoutDashboard,
    mobile: true,
  },
  {
    href: '/runs/demo',
    matchPrefix: '/runs',
    label: 'Panel Agen AI',
    shortLabel: 'Agen',
    group: 'operasional',
    icon: Bot,
    mobile: true,
  },
  {
    href: '/approvals',
    matchPrefix: '/approvals',
    label: 'Persetujuan G1–G5',
    shortLabel: 'Gerbang',
    group: 'operasional',
    icon: CheckSquare,
    mobile: true,
  },
  {
    href: '/receipts',
    matchPrefix: '/receipts',
    label: 'Penerimaan 3-Way',
    shortLabel: 'Terima',
    group: 'kendali',
    icon: PackageCheck,
  },
  {
    href: '/exceptions',
    matchPrefix: '/exceptions',
    label: 'Aturan R1–R10',
    shortLabel: 'Aturan',
    group: 'kendali',
    icon: AlertTriangle,
  },
  {
    href: '/reports/active',
    matchPrefix: '/reports',
    label: 'Laporan Periode',
    shortLabel: 'Laporan',
    group: 'kendali',
    icon: FileBarChart2,
  },
  {
    href: '/audit/latest',
    matchPrefix: '/audit',
    label: 'Jejak Audit',
    shortLabel: 'Audit',
    group: 'kendali',
    icon: History,
    mobile: true,
  },
];

export function AppShell({ children }: Readonly<{ children: React.ReactNode }>) {
  const pathname = usePathname();
  const router = useRouter();
  const session = useSyncExternalStore(subscribeSession, getSession, getServerSnapshot);
  const [switchingRole, setSwitchingRole] = useState<UserRole | null>(null);

  const isAuthPage = pathname === '/login';

  async function quickSwitchRole(role: UserRole, landingPath: string): Promise<void> {
    setSwitchingRole(role);
    try {
      const next = await demoLogin(role);
      setSession(next);
      router.push(landingPath);
    } finally {
      setSwitchingRole(null);
    }
  }

  if (isAuthPage) {
    return (
      <main className="flex min-h-[calc(100dvh-56px)] items-center justify-center bg-grouped px-4 py-10 sm:px-6">
        <div className="w-full max-w-3xl">{children}</div>
      </main>
    );
  }

  const operationalNav = NAV_ITEMS.filter((i) => i.group === 'operasional');
  const controlNav = NAV_ITEMS.filter((i) => i.group === 'kendali');

  return (
    <div className="flex min-h-[calc(100dvh-56px)] bg-surface">
      {/* Left macOS Vibrancy Sidebar */}
      <aside
        aria-label="Navigasi utama"
        className="hidden w-60 shrink-0 flex-col justify-between border-r border-border bg-sidebar/85 px-3 py-4 backdrop-blur-2xl lg:flex"
      >
        <div className="space-y-5">
          <div>
            <p className="px-2.5 pb-1.5 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
              Operasional
            </p>
            <nav className="space-y-0.5">
              {operationalNav.map((item) => {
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

          <div>
            <p className="px-2.5 pb-1.5 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
              Kendali &amp; Audit
            </p>
            <nav className="space-y-0.5">
              {controlNav.map((item) => {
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
      <aside
        aria-label="Inspektor sistem"
        className="hidden w-76 shrink-0 flex-col gap-4 border-l border-border bg-inspector px-5 py-6 xl:flex"
      >
        <div className="rounded-2xl border border-border bg-surface p-4">
          <p className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
            Ganti Peran Cepat
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Uji alur pembuat vs penyetuju dalam 1 klik.
          </p>
          <div className="mt-3 space-y-1.5">
            {DEMO_PERSONAS.map((persona) => {
              const active = session?.user.role === persona.role;
              return (
                <button
                  key={persona.role}
                  type="button"
                  disabled={switchingRole !== null}
                  onClick={() => {
                    void quickSwitchRole(persona.role, persona.landingPath);
                  }}
                  className={cn(
                    'flex w-full cursor-pointer items-center justify-between rounded-xl px-3 py-2 text-left text-xs transition-all active:scale-[0.98]',
                    active
                      ? 'bg-foreground text-surface shadow-xs'
                      : 'bg-grouped text-foreground hover:bg-foreground/[0.07]',
                  )}
                >
                  <div>
                    <p className="font-semibold">{persona.name}</p>
                    <p className={active ? 'text-surface/75' : 'text-muted-foreground'}>
                      {ROLE_LABELS[persona.role]}
                    </p>
                  </div>
                  {active ? (
                    <span className="h-2 w-2 rounded-full bg-pass" aria-hidden="true" />
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>

        <div className="rounded-2xl border border-border bg-surface p-4">
          <p className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
            Jaminan Keamanan Gerbang
          </p>
          <ul className="mt-2.5 divide-y divide-border text-xs">
            <li className="flex items-center justify-between py-2">
              <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                <Fingerprint className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                Integritas Isi
              </span>
              <span className="font-mono font-semibold text-foreground">SHA-256</span>
            </li>
            <li className="flex items-center justify-between py-2">
              <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                <Lock className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                Masa Berlaku
              </span>
              <span className="font-semibold text-foreground">12 Jam · 1× Pakai</span>
            </li>
            <li className="flex items-center justify-between pt-2">
              <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                <ShieldCheck className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                Aturan R4
              </span>
              <span className="font-semibold text-fail">Tanpa Pengecualian</span>
            </li>
          </ul>
        </div>
      </aside>

      {/* Mobile iOS-Style Frosted Tab Bar (360px ready) */}
      <nav
        aria-label="Navigasi seluler"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/90 backdrop-blur-2xl lg:hidden"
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
                  'flex flex-col items-center justify-center gap-0.5 py-2.5 text-[10.5px] font-semibold',
                  active ? 'text-primary' : 'text-muted-foreground',
                )}
              >
                <Icon className="h-4.5 w-4.5" />
                <span>{item.shortLabel}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
