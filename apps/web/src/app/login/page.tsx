'use client';

import type { UserRole } from '@dapurjaga/shared';
import { ChevronRight, ShieldCheck, UserCheck, Users } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { ApiError, demoLogin, fetchMe } from '@/lib/api';
import { DEMO_PERSONAS, ROLE_LABELS, setSession } from '@/lib/auth';

const PERSONA_ICONS: Readonly<
  Record<UserRole, React.ComponentType<{ readonly className?: string }>>
> = {
  PENGAWAS_KEUANGAN: UserCheck,
  KEPALA_SPPG: ShieldCheck,
  MITRA: Users,
};

const PERSONA_DESCRIPTIONS: Readonly<Record<UserRole, string>> = {
  PENGAWAS_KEUANGAN:
    'Menyiapkan rencana belanja harian, memantau sisa pagu, dan mencatat penerimaan barang.',
  KEPALA_SPPG:
    'Meninjau ringkasan pesanan dari ponsel, lalu menyetujui atau menolak dengan catatan.',
  MITRA: 'Memberikan persetujuan kedua untuk pencairan pembayaran dan memantau laporan periode.',
};

export default function LoginPage() {
  const router = useRouter();
  const [loadingRole, setLoadingRole] = useState<UserRole | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleSelectRole(role: UserRole, landingPath: string): Promise<void> {
    setLoadingRole(role);
    setErrorMessage(null);
    try {
      const session = await demoLogin(role);
      const me = await fetchMe(session.accessToken).catch(() => null);
      setSession(me ? { ...session, sppgName: me.sppgName } : session);
      router.push(landingPath);
    } catch (error) {
      if (error instanceof ApiError) {
        setErrorMessage(`${error.code}: ${error.message}`);
      } else {
        setErrorMessage('Tidak dapat menghubungi server masuk demo. Pastikan server berjalan.');
      }
      setLoadingRole(null);
    }
  }

  return (
    <div className="space-y-7">
      <div className="space-y-2.5 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-xs">
          <ShieldCheck className="h-6 w-6" aria-hidden="true" />
        </div>
        <h1 className="text-2xl font-bold tracking-[-0.03em] text-foreground sm:text-[28px]">
          Masuk ke DapurJaga
        </h1>
        <p className="mx-auto max-w-sm text-sm leading-relaxed text-muted-foreground">
          Pilih peran demo untuk mencoba alur belanja dan persetujuan dapur tanpa kata sandi.
        </p>
      </div>

      {errorMessage ? (
        <div
          role="alert"
          className="rounded-2xl border border-fail/20 bg-fail-surface px-4 py-3 text-sm font-medium text-fail"
        >
          {errorMessage}
        </div>
      ) : null}

      <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface shadow-xs">
        {DEMO_PERSONAS.map((persona) => {
          const Icon = PERSONA_ICONS[persona.role];
          const isBusy = loadingRole === persona.role;
          return (
            <button
              key={persona.role}
              type="button"
              disabled={loadingRole !== null}
              onClick={() => {
                void handleSelectRole(persona.role, persona.landingPath);
              }}
              className="flex w-full cursor-pointer items-center justify-between gap-4 px-5 py-4 text-left transition-colors hover:bg-grouped/70 active:bg-grouped disabled:opacity-50"
            >
              <div className="flex items-start gap-3.5">
                <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary-surface text-primary">
                  <Icon className="h-4.5 w-4.5" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-sm font-semibold text-foreground">{persona.name}</p>
                  <p className="text-xs font-medium text-primary">{ROLE_LABELS[persona.role]}</p>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    {PERSONA_DESCRIPTIONS[persona.role]}
                  </p>
                </div>
              </div>
              <span className="shrink-0 text-xs font-medium text-primary">
                {isBusy ? (
                  'Masuk…'
                ) : (
                  <ChevronRight className="h-4 w-4 text-subtle" aria-hidden="true" />
                )}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
