import { ArrowRight, Compass } from 'lucide-react';
import Link from 'next/link';

export default function NotFoundPage() {
  return (
    <div className="mx-auto max-w-lg rounded-3xl border border-border bg-grouped p-8 text-center">
      <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-surface text-muted-foreground shadow-xs">
        <Compass className="h-6 w-6" aria-hidden="true" />
      </span>
      <p className="tabular mt-4 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
        404 · Tidak Ditemukan
      </p>
      <h1 className="mt-1 text-2xl font-bold tracking-[-0.03em] text-foreground">
        Halaman tidak ditemukan
      </h1>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
        Tautan yang Anda buka tidak tersedia atau sudah berpindah. Kembali ke ringkasan periode
        untuk melanjutkan.
      </p>

      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <Link
          href="/dashboard"
          className="inline-flex h-10 items-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-xs"
        >
          Ke Ringkasan Periode
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
        <Link
          href="/login"
          className="inline-flex h-10 items-center rounded-full bg-surface px-5 text-sm font-semibold text-foreground shadow-xs"
        >
          Pilih Peran Demo
        </Link>
      </div>
    </div>
  );
}
