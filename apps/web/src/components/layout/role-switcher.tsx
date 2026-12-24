'use client';

import type { UserRole } from '@dapurjaga/shared';
import { Check, ChevronDown, LogOut } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import { ApiError, demoLogin, fetchMe } from '@/lib/api';
import { clearSession, DEMO_PERSONAS, ROLE_LABELS, setSession, type DemoSession } from '@/lib/auth';
import { cn } from '@/lib/utils';

interface RoleSwitcherProps {
  readonly session: DemoSession;
}

function getInitial(name: string): string {
  const first = name.trim().charAt(0);
  return first ? first.toUpperCase() : 'D';
}

/**
 * Quiet macOS-style top-right account menu popover.
 * Lets demo users switch between Pengawas Keuangan, Kepala SPPG, and Mitra
 * in one click without crowding the main canvas with a 3rd column.
 */
export function RoleSwitcher({ session }: RoleSwitcherProps) {
  const router = useRouter();
  const containerRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [switchingRole, setSwitchingRole] = useState<UserRole | null>(null);
  const [switchError, setSwitchError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;

    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') setOpen(false);
    }

    function handlePointerDown(event: MouseEvent): void {
      const target = event.target;
      if (target instanceof Node && !containerRef.current?.contains(target)) {
        setOpen(false);
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [open]);

  async function handleSwitchRole(role: UserRole, landingPath: string): Promise<void> {
    if (role === session.user.role) {
      setOpen(false);
      return;
    }
    setSwitchingRole(role);
    setSwitchError(null);
    try {
      const next = await demoLogin(role);
      const me = await fetchMe(next.accessToken).catch(() => null);
      setSession(me ? { ...next, sppgName: me.sppgName } : next);
      setOpen(false);
      router.push(landingPath);
    } catch (err) {
      setSwitchError(
        err instanceof ApiError ? err.message : 'Gagal mengganti peran. Periksa koneksi server.',
      );
    } finally {
      setSwitchingRole(null);
    }
  }

  function handleLogout(): void {
    setOpen(false);
    clearSession();
    router.push('/login');
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Akun aktif: ${session.user.name}, ${ROLE_LABELS[session.user.role]}. Buka menu ganti peran`}
        onClick={() => {
          setOpen((prev) => !prev);
          setSwitchError(null);
        }}
        className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-full border border-border bg-grouped/80 py-1 pr-2.5 pl-1.5 text-left transition-colors hover:bg-foreground/[0.06]"
      >
        <span
          aria-hidden="true"
          className="flex h-5.5 w-5.5 shrink-0 items-center justify-center rounded-full bg-primary-surface text-[11px] font-semibold text-primary"
        >
          {getInitial(session.user.name)}
        </span>
        <span className="max-w-24 truncate text-xs font-medium text-foreground sm:max-w-none">
          {session.user.name}
        </span>
        <span className="hidden text-xs text-muted-foreground lg:inline">
          · {ROLE_LABELS[session.user.role]}
        </span>
        <ChevronDown
          aria-hidden="true"
          className={cn(
            'h-3.5 w-3.5 text-muted-foreground transition-transform duration-150',
            open && 'rotate-180',
          )}
        />
      </button>

      {open ? (
        <div
          role="menu"
          aria-label="Ganti peran demo"
          className="animate-apple-rise absolute right-0 z-40 mt-2 w-72 origin-top-right rounded-2xl border border-border-strong bg-surface/95 p-1.5 shadow-lg backdrop-blur-2xl"
        >
          <p className="px-2.5 pt-1.5 pb-1 text-[11px] font-medium text-subtle">Ganti peran demo</p>

          {switchError ? (
            <p
              role="alert"
              className="mx-1.5 mb-1.5 rounded-xl bg-fail-surface px-2.5 py-1.5 text-xs text-fail"
            >
              {switchError}
            </p>
          ) : null}

          <div className="space-y-0.5">
            {DEMO_PERSONAS.map((persona) => {
              const active = session.user.role === persona.role;
              const isBusy = switchingRole === persona.role;
              return (
                <button
                  key={persona.role}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  disabled={switchingRole !== null}
                  onClick={() => {
                    void handleSwitchRole(persona.role, persona.landingPath);
                  }}
                  className={cn(
                    'flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition-colors disabled:opacity-50',
                    active ? 'bg-grouped text-foreground' : 'text-foreground hover:bg-grouped/70',
                  )}
                >
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-medium text-foreground">
                      {persona.name}
                    </p>
                    <p className="truncate text-[11.5px] text-muted-foreground">
                      {ROLE_LABELS[persona.role]}
                    </p>
                  </div>
                  {isBusy ? (
                    <span className="shrink-0 text-[11px] font-medium text-primary">Beralih…</span>
                  ) : active ? (
                    <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                  ) : null}
                </button>
              );
            })}
          </div>

          <div className="my-1.5 border-t border-border" />

          <button
            type="button"
            role="menuitem"
            onClick={handleLogout}
            className="flex w-full cursor-pointer items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[13px] font-medium text-muted-foreground transition-colors hover:bg-grouped/70 hover:text-foreground"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            Keluar ke halaman masuk
          </button>
        </div>
      ) : null}
    </div>
  );
}
