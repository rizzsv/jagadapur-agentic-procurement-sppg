import { formatWib, type HealthResponse } from '@dapurjaga/shared';

import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

/**
 * Renders the API health result, or why it could not be read.
 *
 * The failure branch is not an afterthought: Cloud Run and Neon both cold start
 * (INFRA.md §9), so "cannot reach the API" is a normal first impression and the
 * card says what to do about it rather than showing an empty panel.
 */

export type HealthState =
  | { readonly kind: 'ok'; readonly health: HealthResponse }
  | { readonly kind: 'error'; readonly message: string };

function DetailRow({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div>
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="tabular text-sm font-medium">{value}</dd>
    </div>
  );
}

export function HealthStatusCard({ state }: { readonly state: HealthState }) {
  if (state.kind === 'error') {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Status API</CardTitle>
          <CardDescription>Dibaca dari endpoint /api/v1/health</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Badge variant="fail">Tidak terhubung</Badge>
          <p className="text-sm text-muted-foreground">{state.message}</p>
          <p className="text-sm text-muted-foreground">
            Backend mungkin sedang cold start. Tunggu beberapa detik lalu muat ulang halaman.
          </p>
        </CardContent>
      </Card>
    );
  }

  const { health } = state;
  const { database } = health.dependencies;
  const databaseDetail =
    database.status === 'up'
      ? database.latencyMs === null
        ? 'terhubung'
        : `terhubung · ${String(database.latencyMs)} ms`
      : 'tidak terhubung';

  return (
    <Card>
      <CardHeader>
        <CardTitle>Status API</CardTitle>
        <CardDescription>Dibaca dari endpoint /api/v1/health</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Badge variant={health.status === 'ok' ? 'pass' : 'warn'}>
          {health.status === 'ok' ? 'Terhubung' : 'Sebagian bermasalah'}
        </Badge>
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <DetailRow label="Basis data" value={databaseDetail} />
          <DetailRow label="Versi commit" value={health.version} />
          <DetailRow label="Uptime" value={`${String(health.uptimeSeconds)} detik`} />
          <DetailRow label="Diperiksa" value={formatWib(health.checkedAt)} />
        </dl>
      </CardContent>
    </Card>
  );
}
