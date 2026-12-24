'use client';

import type { UserRole } from '@dapurjaga/shared';
import { Fingerprint, Lock, ShieldCheck } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { ApiError, demoLogin, fetchMe } from '@/lib/api';
import { DEMO_PERSONAS, ROLE_LABELS, setSession } from '@/lib/auth';
import { cn } from '@/lib/utils';

interface InspectorPanelProps {
  readonly activeRole: UserRole | null;
}

export function InspectorPanel({ activeRole }: InspectorPanelProps) {
  const router = useRouter();
  const [switchingRole, setSwitchingRole] = useState<UserRole | null>(null);
  const [switchError, setSwitchError] = useState<string | null>(null);

  async function quickSwitchRole(role: UserRole, landingPath: string): Promise<void> {
    setSwitchingRole(role);
    setSwitchError(null);
    try {
      const next = await demoLogin(role);
      const me = await fetchMe(next.accessToken).catch(() => null);
      setSession(me ? { ...next, sppgName: me.sppgName } : next);
      router.push(landingPath);
    } catch (err) {
      setSwitchError(
        err instanceof ApiError ? err.message : 'Gagal mengganti peran demo. Periksa koneksi API.',
      );
    } finally {
      setSwitchingRole(null);
    }
  }

  return (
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
        {switchError ? (
          <p
            role="alert"
            className="mt-2 rounded-xl bg-fail-surface px-2.5 py-1.5 text-xs text-fail"
          >
            {switchError}
          </p>
        ) : null}
        <div className="mt-3 space-y-1.5">
          {DEMO_PERSONAS.map((persona) => {
            const active = activeRole === persona.role;
            return (
              <button
                key={persona.role}
                type="button"
                disabled={switchingRole !== null}
                onClick={() => {
                  void quickSwitchRole(persona.role, persona.landingPath);
                }}
                className={cn(
                  'flex w-full cursor-pointer items-center justify-between rounded-xl px-3 py-2 text-left text-xs transition-all active:scale-[0.98] disabled:opacity-50',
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
  );
}
