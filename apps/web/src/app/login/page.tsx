'use client';

import type { UserRole } from '@dapurjaga/shared';
import { ArrowRight, KeyRound, ShieldCheck, UserCheck, Users } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ApiError, demoLogin } from '@/lib/api';
import { DEMO_PERSONAS, setSession } from '@/lib/auth';

const PERSONA_ICONS: Readonly<Record<UserRole, React.ComponentType<{ readonly className?: string }>>> = {
  PENGAWAS_KEUANGAN: UserCheck,
  KEPALA_SPPG: ShieldCheck,
  MITRA: Users,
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
      setSession(session);
      router.push(landingPath);
    } catch (error) {
      if (error instanceof ApiError) {
        setErrorMessage(`${error.code}: ${error.message}`);
      } else {
        setErrorMessage('Tidak dapat menghubungi server login demo. Pastikan API berjalan.');
      }
      setLoadingRole(null);
    }
  }

  return (
    <div className="w-full space-y-6">
      <div className="space-y-2 text-center">
        <Badge variant="neutral" className="mx-auto gap-1.5">
          <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
          Masuk Peran Demo (Tanpa Kata Sandi)
        </Badge>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          Pilih Peran Dapur SPPG Melati
        </h1>
        <p className="mx-auto max-w-xl text-sm text-muted-foreground">
          Setiap peran menerima token JWT demo 12 jam dari backend untuk menguji alur pembuat vs
          penyetuju (maker-checker) secara nyata.
        </p>
      </div>

      {errorMessage ? (
        <div
          role="alert"
          className="rounded-xl border border-fail/30 bg-fail-surface px-4 py-3 text-sm text-fail"
        >
          {errorMessage}
        </div>
      ) : null}

      <div className="grid gap-4 md:grid-cols-3">
        {DEMO_PERSONAS.map((persona) => {
          const Icon = PERSONA_ICONS[persona.role];
          const isBusy = loadingRole === persona.role;
          return (
            <Card
              key={persona.role}
              className="flex flex-col justify-between bg-surface transition-colors hover:border-primary/40"
            >
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary-surface text-primary">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <Badge variant="neutral" className="text-xs">
                    {persona.role}
                  </Badge>
                </div>
                <CardTitle className="mt-3 text-base">{persona.name}</CardTitle>
                <CardDescription className="font-medium text-foreground/80">
                  {persona.title}
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-1 flex-col justify-between gap-5">
                <p className="text-sm leading-relaxed text-muted-foreground">{persona.summary}</p>
                <Button
                  variant="primary"
                  className="w-full"
                  disabled={loadingRole !== null}
                  onClick={() => {
                    void handleSelectRole(persona.role, persona.landingPath);
                  }}
                >
                  {isBusy ? 'Memproses...' : `Masuk sebagai ${persona.name}`}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Button>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
