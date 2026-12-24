'use client';

import { APP_DISPLAY_NAME, SYNTHETIC_DATA_NOTICE } from '@dapurjaga/shared';
import { LogIn, LogOut, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useSyncExternalStore } from 'react';

import { fetchMe } from '@/lib/api';
import {
  clearSession,
  getSession,
  ROLE_LABELS,
  subscribeSession,
  updateSessionSppgName,
} from '@/lib/auth';

function getServerSnapshot(): null {
  return null;
}

/**
 * macOS-inspired translucent toolbar. The synthetic-data notice stays visibly
 * rendered with high contrast on every route, including /login (FRONTEND.md §6).
 */
export function AppHeader() {
  const router = useRouter();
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

  function handleLogout(): void {
    clearSession();
    router.push('/login');
  }

  return (
    <header className="sticky top-0 z-30 border-b border-border bg-surface/85 backdrop-blur-2xl">
      <div className="flex min-h-14 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-4 py-2 sm:flex-nowrap sm:px-6 sm:py-0">
        <Link href="/dashboard" className="flex items-center gap-2.5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-xs">
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="flex items-baseline gap-2">
            <span className="text-[14px] font-semibold tracking-[-0.02em] text-foreground">
              {APP_DISPLAY_NAME}
            </span>
            <span className="hidden text-xs text-muted-foreground md:inline">
              {session?.sppgName ?? 'Dapur SPPG'}
            </span>
          </div>
        </Link>

        <div className="order-last flex w-full justify-center sm:order-none sm:w-auto">
          <span
            role="note"
            aria-label={SYNTHETIC_DATA_NOTICE}
            className="inline-flex items-center gap-1.5 rounded-full border border-warn/35 bg-warn-surface px-3 py-0.5 text-[11.5px] font-semibold tracking-[-0.01em] text-foreground"
          >
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warn" aria-hidden="true" />
            {SYNTHETIC_DATA_NOTICE}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {session ? (
            <div className="flex items-center gap-1 rounded-full border border-border bg-grouped/80 p-1 pl-3">
              <span className="max-w-28 truncate text-xs font-medium text-foreground sm:max-w-none">
                {session.user.name}
                <span className="hidden text-muted-foreground lg:inline">
                  {' '}
                  · {ROLE_LABELS[session.user.role]}
                </span>
              </span>
              <button
                type="button"
                onClick={handleLogout}
                aria-label="Ganti peran demo"
                className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full bg-surface px-2.5 text-[11px] font-semibold text-foreground shadow-xs transition-transform active:scale-95"
              >
                <LogOut className="h-3 w-3" aria-hidden="true" />
                <span className="hidden sm:inline">Ganti</span>
              </button>
            </div>
          ) : (
            <Link
              href="/login"
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-foreground px-3.5 text-xs font-semibold text-surface transition-transform active:scale-95"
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
