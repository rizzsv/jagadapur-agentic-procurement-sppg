'use client';

import { APP_DISPLAY_NAME, SYNTHETIC_DATA_NOTICE } from '@dapurjaga/shared';
import { LogIn, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useSyncExternalStore } from 'react';

import { fetchMe } from '@/lib/api';
import { getSession, subscribeSession, updateSessionSppgName } from '@/lib/auth';
import { cn } from '@/lib/utils';

import { RoleSwitcher } from './role-switcher';

function getServerSnapshot(): null {
  return null;
}

interface AppHeaderProps {
  readonly showBrandOnDesktop?: boolean;
}

/**
 * Floating translucent macOS toolbar with zero harsh bottom border.
 * Keeps SYNTHETIC_DATA_NOTICE ("Data fiktif untuk demo") visibly rendered with
 * accessible contrast on every route, including /login (FRONTEND.md §6).
 */
export function AppHeader({ showBrandOnDesktop = false }: AppHeaderProps) {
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
    <header className="apple-toolbar sticky top-0 z-20">
      <div className="mx-auto flex min-h-14 max-w-[1000px] flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-2.5 sm:flex-nowrap sm:px-8 lg:px-10">
        <Link
          href="/dashboard"
          className={cn(
            'flex min-w-0 items-center gap-2.5 transition-opacity hover:opacity-90',
            showBrandOnDesktop ? 'flex' : 'flex lg:hidden',
          )}
        >
          <span className="apple-app-icon flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] text-primary-foreground">
            <ShieldCheck className="h-4.5 w-4.5" aria-hidden="true" />
          </span>
          <div className="flex min-w-0 items-baseline gap-2">
            <span className="text-[14.5px] font-semibold tracking-[-0.02em] text-foreground">
              {APP_DISPLAY_NAME}
            </span>
            <span className="hidden truncate text-xs text-muted-foreground sm:inline">
              {session?.sppgName ?? 'Dapur SPPG'}
            </span>
          </div>
        </Link>

        <div
          className={cn(
            'order-last flex w-full justify-center sm:order-none sm:w-auto',
            showBrandOnDesktop ? '' : 'lg:justify-start',
          )}
        >
          <span
            role="note"
            aria-label={SYNTHETIC_DATA_NOTICE}
            className="apple-pill inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-medium tracking-[-0.01em] text-foreground"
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
              className="inline-flex h-8.5 items-center gap-1.5 rounded-full bg-foreground px-4 text-xs font-medium text-surface shadow-xs transition-opacity hover:opacity-90"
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
