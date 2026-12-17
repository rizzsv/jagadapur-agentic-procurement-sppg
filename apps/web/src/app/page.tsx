import { APP_DISPLAY_NAME } from '@dapurjaga/shared';

import { HealthStatusCard, type HealthState } from '@/features/health/health-status-card';
import { API_BASE_URL, ApiError, fetchHealth } from '@/lib/api';

/**
 * Landing page for the foundation milestone: it proves the web app can reach
 * the API and that the shared contract validates on the way through.
 *
 * Server component, so the fetch happens server side and the browser never
 * sees the API base URL for this view (FRONTEND.md §3.1).
 */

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
    <div className="space-y-6">
      <section className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">{APP_DISPLAY_NAME}</h1>
        <p className="max-w-2xl text-muted-foreground">
          Dari menu 10 hari ke PO yang patuh aturan dalam hitungan menit, dengan setiap rupiah
          menunggu persetujuan manusia.
        </p>
      </section>

      <HealthStatusCard state={state} />

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Tahap pembangunan</h2>
        <p className="text-sm text-muted-foreground">
          Fondasi: monorepo, skema data, dan kerangka deploy. Loop agen, 17 tool, aturan R1–R10, dan
          lima gerbang persetujuan menyusul di tahap berikutnya.
        </p>
      </section>
    </div>
  );
}
