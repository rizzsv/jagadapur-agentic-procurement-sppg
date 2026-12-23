import { APP_DISPLAY_NAME } from '@dapurjaga/shared';
import { ArrowRight, Bot, CheckSquare, ShieldCheck } from 'lucide-react';
import Link from 'next/link';

import { HealthStatusCard, type HealthState } from '@/features/health/health-status-card';
import { API_BASE_URL, ApiError, fetchHealth } from '@/lib/api';

// The whole point is a live reading, so nothing here may be prerendered.
export const dynamic = 'force-dynamic';

async function readHealth(): Promise<HealthState> {
  try {
    return { kind: 'ok', health: await fetchHealth() };
  } catch (error) {
    if (error instanceof ApiError) {
      return { kind: 'error', message: error.message };
    }
    return {
      kind: 'error',
      message: `Tidak bisa menghubungi API di ${API_BASE_URL}`,
    };
  }
}

export default async function HomePage(): Promise<React.ReactElement> {
  const state = await readHealth();

  return (
    <div className="space-y-8">
      <section className="rounded-card border border-border bg-surface p-6 shadow-xs sm:p-8">
        <div className="inline-flex items-center gap-2 rounded-full border border-primary/20 bg-primary-surface px-3 py-1 text-xs font-medium text-primary">
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
          SPPG Melati · Periode 10 Hari · Data Sintetis
        </div>
        <h1 className="mt-4 text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          {APP_DISPLAY_NAME}
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
          Dari menu 10 hari ke PO yang patuh aturan dalam hitungan menit, dengan setiap rupiah
          menunggu persetujuan manusia.
        </p>

        <div className="mt-6 flex flex-wrap gap-3">
          <Link
            href="/login"
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground shadow-xs hover:bg-primary/90"
          >
            Masuk dengan Peran Demo
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
          <Link
            href="/runs/demo"
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-surface px-4 text-sm font-medium text-foreground hover:bg-muted"
          >
            <Bot className="h-4 w-4 text-primary" aria-hidden="true" />
            Lihat Rekaman Alur Agen (SSE)
          </Link>
          <Link
            href="/approvals"
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-surface px-4 text-sm font-medium text-foreground hover:bg-muted"
          >
            <CheckSquare className="h-4 w-4 text-primary" aria-hidden="true" />
            Antrean Persetujuan G1–G5
          </Link>
        </div>
      </section>

      <HealthStatusCard state={state} />
    </div>
  );
}
