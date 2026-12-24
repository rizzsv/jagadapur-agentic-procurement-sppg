'use client';

import { APP_DISPLAY_NAME, SYNTHETIC_DATA_NOTICE } from '@dapurjaga/shared';
import { LogIn, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useSyncExternalStore } from 'react';

import { fetchMe } from '@/lib/api';
import { getSession, subscribeSession, updateSessionSppgName } from '@/lib/auth';

import { RoleSwitcher } from './role-switcher';

function getServerSnapshot(): null {
  return null;
}

/**
 * macOS Sequoia translucent toolbar.
 * Keeps SYNTHETIC_DATA_NOTICE ("Data fiktif untuk demo") visibly rendered with
 * accessible contrast on every route, including /login (FRONTEND.md §6).
 */
export function AppHeader() {
  const session = useSyncExternalStore(subscribeSession, getSession, getServerSnapshot);

  useEffect(() => {
    if (!session || session.sppgName) return;
    const controller = new AbortController();
    void fetchMe(session.accessToken, controller.signal)
      .then((me) => {
        updateSessionSppgName(me.sppgName);
      })
      .catch(() => {
        // Keep generic kitchen label if /me cannot be reached right now.
      });
    return () => {
      controller.abort();
    };
  }, [session]);

  return (
    <header className="sticky top-0 z-30 border-b border-border bg-surface/85 backdrop-blur-2xl">
      <div className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-4 py-2 sm:flex-nowrap sm:px-6 sm:py-0">
        <Link href="/dashboard" className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-xs">
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="flex min-w-0 items-baseline gap-2">
            <span className="text-[14px] font-semibold tracking-[-0.02em] text-foreground">
              {APP_DISPLAY_NAME}
            </span>
            <span className="hidden truncate text-xs text-muted-foreground md:inline">
              {session?.sppgName ?? 'Dapur SPPG'}
            </span>
          </div>
        </Link>

        <div className="order-last flex w-full justify-center sm:order-none sm:w-auto">
          <span
            role="note"
            aria-label={SYNTHETIC_DATA_NOTICE}
            className="inline-flex items-center gap-1.5 rounded-full border border-border bg-grouped px-3 py-0.5 text-[11.5px] font-medium tracking-[-0.01em] text-foreground"
          >
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warn" aria-hidden="true" />
            {SYNTHETIC_DATA_NOTICE}
          </span>
        </div>

        <div className="flex shrink-0 items-center">
          {session ? (
            <RoleSwitcher session={session} />
          ) : (
            <Link
              href="/login"
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-foreground px-3.5 text-xs font-medium text-surface transition-opacity hover:opacity-90"
            >
              <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
              Masuk
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}
