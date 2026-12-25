'use client';

import { formatRupiah, formatShortHash, type ApprovalDetail } from '@dapurjaga/shared';
import { AlertTriangle, Fingerprint, ShieldAlert, X } from 'lucide-react';
import { useEffect, useRef } from 'react';

import { Button } from '@/components/ui/button';
import { headlineFor } from './payload-headline';

interface G4ConfirmDialogProps {
  readonly open: boolean;
  readonly detail: ApprovalDetail;
  readonly busy: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

/**
 * Second-step confirmation modal for G4 payment approvals (FRONTEND.md §5.6).
 * Accessible dialog with Escape-to-close and explicit bank-account + dual-approver warning.
 */
export function G4ConfirmDialog({ open, detail, busy, onCancel, onConfirm }: G4ConfirmDialogProps) {
  const cancelButtonRef = useRef<HTMLButtonElement | null>(null);
  const headline = headlineFor(detail.payload);

  useEffect(() => {
    if (!open) return;
    cancelButtonRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape' && !busy) {
        onCancel();
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, busy, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/40 p-4 backdrop-blur-xs"
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) {
          onCancel();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="g4-confirm-title"
        aria-describedby="g4-confirm-desc"
        className="animate-apple-rise apple-popover w-full max-w-md rounded-[26px] p-6"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-fail-surface text-fail">
              <ShieldAlert className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <p className="text-[11px] font-semibold tracking-wide text-fail uppercase">
                Konfirmasi Kedua · Pembayaran
              </p>
              <h2
                id="g4-confirm-title"
                className="text-base font-semibold tracking-[-0.015em] text-foreground"
              >
                Konfirmasi Pencairan Dana
              </h2>
            </div>
          </div>

          <button
            type="button"
            disabled={busy}
            aria-label="Tutup dialog konfirmasi pembayaran"
            onClick={onCancel}
            className="cursor-pointer rounded-full p-1.5 text-muted-foreground transition-colors hover:bg-grouped hover:text-foreground disabled:opacity-45"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-5 divide-y divide-border overflow-hidden rounded-2xl border border-border bg-grouped/60 text-xs">
          <div className="flex items-center justify-between gap-2 px-4 py-3">
            <span className="text-muted-foreground">Total Nominal</span>
            <span className="tabular text-base font-bold text-foreground">
              {headline.amountRupiah !== null ? formatRupiah(headline.amountRupiah) : '—'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 px-4 py-3">
            <span className="text-muted-foreground">Kode Verifikasi</span>
            <span
              className="inline-flex items-center gap-1 font-mono font-semibold text-foreground"
              title={`Kode verifikasi penuh: ${detail.payloadHash}`}
            >
              <Fingerprint className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              {formatShortHash(detail.payloadHash)}
            </span>
          </div>
        </div>

        <div
          id="g4-confirm-desc"
          className="mt-3.5 flex items-start gap-2.5 rounded-2xl bg-warn-surface/70 px-4 py-3 text-xs leading-relaxed text-foreground"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden="true" />
          <p>
            Pastikan <strong>rekening tujuan pemasok sudah terverifikasi</strong>. Pencairan dana
            memerlukan <strong>persetujuan ganda (Kepala SPPG &amp; Perwakilan Mitra)</strong> dan
            tidak dapat dibatalkan setelah diproses.
          </p>
        </div>

        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button ref={cancelButtonRef} variant="secondary" disabled={busy} onClick={onCancel}>
            Batal
          </Button>
          <Button variant="danger" disabled={busy} onClick={onConfirm}>
            {busy ? 'Menyimpan…' : 'Ya, Konfirmasi Pembayaran'}
          </Button>
        </div>
      </div>
    </div>
  );
}
