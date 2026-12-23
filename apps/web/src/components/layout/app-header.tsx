'use client';

import { APP_DISPLAY_NAME, SYNTHETIC_DATA_NOTICE } from '@dapurjaga/shared';
import { LogIn, LogOut, ShieldCheck, UserCircle2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useSyncExternalStore } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { clearSession, getSession, ROLE_LABELS, subscribeSession } from '@/lib/auth';

function getServerSnapshot(): null {
  return null;
}

/**
 * Header for every page. The synthetic-data label is required on all of them
 * (FRONTEND.md §6), so it lives here rather than being repeated per route.
 */
export function AppHeader() {
  const router = useRouter();
  const session = useSyncExternalStore(subscribeSession, getSession, getServerSnapshot);

  function handleLogout(): void {
    clearSession();
    router.push('/login');
  }

  return (
    <header className="sticky top-0 z-30 border-b border-border bg-surface/85 backdrop-blur-xl">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <Link href="/dashboard" className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-xs">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="leading-tight">
              <p className="text-sm font-semibold tracking-tight text-foreground">
                {APP_DISPLAY_NAME}
              </p>
              <p className="hidden text-xs text-muted-foreground sm:block">
                SPPG Melati · Pengadaan &amp; Kepatuhan
              </p>
            </div>
          </Link>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="warn" className="text-xs">
            {SYNTHETIC_DATA_NOTICE}
          </Badge>

          {session ? (
            <div className="flex items-center gap-2 rounded-full border border-border bg-muted/60 py-1 pr-1.5 pl-3">
              <UserCircle2 className="h-4 w-4 text-primary" aria-hidden="true" />
              <span className="text-xs font-medium text-foreground">
                {session.user.name}{' '}
                <span className="hidden text-muted-foreground sm:inline">
                  · {ROLE_LABELS[session.user.role]}
                </span>
              </span>
              <Button
                variant="ghost"
                size="sm"
                onClick={handleLogout}
                className="h-6 rounded-full px-2 text-xs"
                title="Ganti peran demo"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="sr-only sm:not-sr-only">Ganti</span>
              </Button>
            </div>
          ) : (
            <Link
              href="/login"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-muted"
            >
              <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
              Masuk Demo
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}
