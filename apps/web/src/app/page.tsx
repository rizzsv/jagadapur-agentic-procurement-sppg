import { APP_DISPLAY_NAME, formatWib } from '@dapurjaga/shared';
import { ArrowRight, CheckSquare, ChevronDown, Sparkles } from 'lucide-react';
import Link from 'next/link';

import type { HealthState } from '@/features/health/health-status-card';
import { API_BASE_URL, ApiError, fetchHealth } from '@/lib/api';

// Live health reading must never be prerendered.
export const dynamic = 'force-dynamic';

const HIGHLIGHTS = [
  {
    step: '01',
    title: 'Rencana bahan otomatis',
    body: 'Membaca jadwal menu 10 hari, menghitung kebutuhan bahan, dan mengecek sisa stok dapur.',
  },
  {
    step: '02',
    title: 'Pemeriksaan aturan & harga acuan',
    body: 'Setiap draf pesanan dicek terhadap batas pagu, kewajaran harga pasar, dan kuota pemasok lokal.',
  },
  {
    step: '03',
    title: 'Persetujuan di tangan pengelola',
    body: 'Pesanan dan pembayaran tidak pernah jalan sendiri — setiap keputusan membutuhkan persetujuan manusia.',
  },
] as const;

async function readHealth(): Promise<HealthState> {
  try {
    return { kind: 'ok', health: await fetchHealth() };
  } catch (error) {
    if (error instanceof ApiError) {
      return { kind: 'error', message: error.message };
    }
    return {
      kind: 'error',
      message: `Tidak bisa menghubungi server di ${API_BASE_URL}`,
    };
  }
}

function LiveServerStatus({ state }: { readonly state: HealthState }) {
  if (state.kind === 'error') {
    return (
      <details className="group rounded-2xl border border-border bg-grouped/60 px-4 py-3 text-xs">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3">
          <span className="inline-flex items-center gap-2 font-medium text-foreground">
            <span className="h-2 w-2 rounded-full bg-fail" aria-hidden="true" />
            Server belum terhubung
          </span>
          <span className="inline-flex items-center gap-1 text-muted-foreground">
            Detail
            <ChevronDown
              className="h-3.5 w-3.5 transition-transform group-open:rotate-180"
              aria-hidden="true"
            />
          </span>
        </summary>
        <div className="mt-3 space-y-1 border-t border-border pt-3 text-muted-foreground">
          <p>{state.message}</p>
          <p>Server mungkin sedang memulai ulang. Tunggu beberapa detik lalu muat ulang halaman.</p>
        </div>
      </details>
    );
  }

  const { health } = state;
  const db = health.dependencies.database;
  const dbText =
    db.status === 'up'
      ? db.latencyMs === null
        ? 'Terhubung'
        : `Terhubung (${String(db.latencyMs)} ms)`
      : 'Tidak terhubung';

  return (
    <details className="group rounded-2xl border border-border bg-grouped/60 px-4 py-3 text-xs">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3">
        <span className="inline-flex items-center gap-2 font-medium text-foreground">
          <span
            className={`h-2 w-2 rounded-full ${health.status === 'ok' ? 'bg-pass' : 'bg-warn'}`}
            aria-hidden="true"
          />
          {health.status === 'ok' ? 'Sistem aktif & siap digunakan' : 'Sebagian layanan terganggu'}
        </span>
        <span className="inline-flex items-center gap-1 text-muted-foreground">
          Status server
          <ChevronDown
            className="h-3.5 w-3.5 transition-transform group-open:rotate-180"
            aria-hidden="true"
          />
        </span>
      </summary>
      <dl className="mt-3 grid grid-cols-2 gap-3 border-t border-border pt-3 sm:grid-cols-4">
        <div>
          <dt className="text-subtle">Basis data</dt>
          <dd className="tabular mt-0.5 font-medium text-foreground">{dbText}</dd>
        </div>
        <div>
          <dt className="text-subtle">Versi</dt>
          <dd className="mt-0.5 font-mono font-medium text-foreground">{health.version}</dd>
        </div>
        <div>
          <dt className="text-subtle">Aktif selama</dt>
          <dd className="tabular mt-0.5 font-medium text-foreground">
            {String(health.uptimeSeconds)} detik
          </dd>
        </div>
        <div>
          <dt className="text-subtle">Diperiksa</dt>
          <dd className="tabular mt-0.5 font-medium text-foreground">
            {formatWib(health.checkedAt)}
          </dd>
        </div>
      </dl>
    </details>
  );
}

export default async function HomePage(): Promise<React.ReactElement> {
  const state = await readHealth();

  return (
    <div className="space-y-12 py-2 sm:py-4">
      <section className="space-y-5">
        <p className="text-xs font-medium tracking-[0.04em] text-primary uppercase">
          Pengadaan Bahan Dapur SPPG · Siklus 10 Hari
        </p>
        <h1 className="max-w-2xl text-3xl leading-[1.12] font-bold tracking-[-0.035em] text-foreground sm:text-[40px]">
          {APP_DISPLAY_NAME}: belanja dapur lebih rapi, setiap rupiah disetujui manusia.
        </h1>
        <p className="max-w-xl text-[15px] leading-relaxed text-muted-foreground">
          Dari rencana menu 10 hari hingga pesanan pemasok yang patuh aturan dalam hitungan menit —
          dengan catatan lengkap dari perencanaan sampai pembayaran.
        </p>

        <div className="flex flex-wrap items-center gap-2.5 pt-2">
          <Link
            href="/login"
            className="inline-flex h-10 items-center gap-2 rounded-full bg-primary px-5 text-sm font-medium text-primary-foreground shadow-xs transition-opacity hover:opacity-90"
          >
            Mulai Demo
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
          <Link
            href="/runs/demo"
            className="inline-flex h-10 items-center gap-2 rounded-full border border-border bg-grouped/80 px-5 text-sm font-medium text-foreground transition-colors hover:bg-foreground/[0.07]"
          >
            <Sparkles className="h-4 w-4 text-primary" aria-hidden="true" />
            Lihat Simulasi Belanja
          </Link>
          <Link
            href="/approvals"
            className="inline-flex h-10 items-center gap-2 rounded-full px-4 text-sm font-medium text-muted-foreground transition-colors hover:bg-foreground/[0.045] hover:text-foreground"
          >
            <CheckSquare className="h-4 w-4" aria-hidden="true" />
            Persetujuan
          </Link>
        </div>
      </section>

      <section aria-label="Cara kerja DapurJaga" className="border-t border-border">
        <div className="divide-y divide-border">
          {HIGHLIGHTS.map((item) => (
            <div
              key={item.step}
              className="grid grid-cols-1 gap-2 py-5 sm:grid-cols-12 sm:items-baseline sm:gap-6"
            >
              <span className="tabular text-xs font-medium text-subtle sm:col-span-1">
                {item.step}
              </span>
              <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-foreground sm:col-span-4">
                {item.title}
              </h2>
              <p className="text-sm leading-relaxed text-muted-foreground sm:col-span-7">
                {item.body}
              </p>
            </div>
          ))}
        </div>
      </section>

      <LiveServerStatus state={state} />
    </div>
  );
}
