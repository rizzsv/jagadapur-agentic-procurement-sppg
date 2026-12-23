'use client';

import { APP_DISPLAY_NAME, SYNTHETIC_DATA_NOTICE } from '@dapurjaga/shared';
import { LogIn, LogOut, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useSyncExternalStore } from 'react';

import { Badge } from '@/components/ui/badge';
import { clearSession, getSession, ROLE_LABELS, subscribeSession } from '@/lib/auth';

function getServerSnapshot(): null {
  return null;
}

/**
 * macOS-inspired translucent toolbar. The synthetic-data notice stays visible
 * on every route (FRONTEND.md §6).
 */
export function AppHeader() {
  const router = useRouter();
  const session = useSyncExternalStore(subscribeSession, getSession, getServerSnapshot);

  function handleLogout(): void {
    clearSession();
    router.push('/login');
  }

  return (
    <header className="sticky top-0 z-30 h-14 border-b border-border bg-surface/80 backdrop-blur-2xl">
      <div className="flex h-full items-center justify-between gap-3 px-4 sm:px-6">
        <Link href="/dashboard" className="flex items-center gap-2.5">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-xs">
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="flex items-baseline gap-2">
            <span className="text-[14px] font-semibold tracking-[-0.02em] text-foreground">
              {APP_DISPLAY_NAME}
            </span>
            <span className="hidden text-xs text-muted-foreground sm:inline">
              SPPG Melati · Zona 1
            </span>
          </div>
        </Link>

        <div className="flex items-center gap-2">
          <Badge variant="warn" className="border-none px-2.5 py-0.5 text-[11px] font-semibold">
            {SYNTHETIC_DATA_NOTICE}
          </Badge>

          {session ? (
            <div className="flex items-center gap-1 rounded-full bg-foreground/[0.05] p-1 pl-3">
              <span className="text-xs font-medium text-foreground">
                {session.user.name}
                <span className="hidden text-muted-foreground sm:inline">
                  {' '}
                  · {ROLE_LABELS[session.user.role]}
                </span>
              </span>
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full bg-surface px-2.5 text-[11px] font-semibold text-foreground shadow-xs transition-transform active:scale-95"
                title="Ganti peran demo"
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
