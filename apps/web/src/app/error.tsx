'use client';

import { AlertTriangle, RotateCcw } from 'lucide-react';
import Link from 'next/link';

import { Button } from '@/components/ui/button';

interface ErrorPageProps {
  readonly error: Error & { readonly digest?: string };
  readonly reset: () => void;
}

export default function ErrorPage({ error, reset }: ErrorPageProps) {
  return (
    <div
      role="alert"
      className="mx-auto max-w-lg rounded-3xl border border-border bg-grouped p-8 text-center"
    >
      <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-fail-surface text-fail">
        <AlertTriangle className="h-6 w-6" aria-hidden="true" />
      </span>
      <p className="mt-4 text-xs font-semibold tracking-wider text-fail uppercase">
        Gangguan Halaman
      </p>
      <h1 className="mt-1 text-2xl font-bold tracking-[-0.03em] text-foreground">
        Terjadi kendala saat memuat halaman
      </h1>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
        {error.message ||
          'Permintaan tidak dapat diselesaikan. Muat ulang atau kembali ke ringkasan.'}
      </p>
      {error.digest ? (
        <p className="mt-2 font-mono text-xs text-subtle">Kode referensi: {error.digest}</p>
      ) : null}

      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <Button variant="primary" size="md" onClick={reset}>
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          Coba Muat Ulang
        </Button>
        <Link
          href="/dashboard"
          className="inline-flex h-9 items-center rounded-full bg-surface px-4 text-[13px] font-semibold text-foreground shadow-xs"
        >
          Kembali ke Ringkasan
        </Link>
      </div>
    </div>
  );
}
