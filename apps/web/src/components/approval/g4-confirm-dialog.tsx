'use client';

import { formatRupiah, formatShortHash, type ApprovalDetail } from '@dapurjaga/shared';
import { AlertTriangle, Fingerprint, ShieldAlert, X } from 'lucide-react';
import { useEffect, useRef } from 'react';

import { Button } from '@/components/ui/button';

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
      className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/45 p-4 backdrop-blur-xs"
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
        className="animate-apple-rise w-full max-w-md rounded-3xl border border-border bg-surface p-5 shadow-xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-fail-surface text-fail">
              <ShieldAlert className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <p className="text-[11px] font-semibold tracking-wider text-fail uppercase">
                Konfirmasi Kedua · Gerbang G4
              </p>
              <h2 id="g4-confirm-title" className="text-base font-bold text-foreground">
                Konfirmasi Pembayaran Pemasok
              </h2>
            </div>
          </div>

          <button
            type="button"
            disabled={busy}
            aria-label="Tutup dialog konfirmasi G4"
            onClick={onCancel}
            className="cursor-pointer rounded-full p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-45"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-4 space-y-2 rounded-2xl bg-grouped p-3.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground">Total Nominal</span>
            <span className="tabular text-base font-bold text-foreground">
              {formatRupiah(detail.payload.grandTotalRupiah)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-border pt-2">
            <span className="text-muted-foreground">Sidik SHA-256</span>
            <span
              className="inline-flex items-center gap-1 font-mono font-semibold text-foreground"
              title={`SHA-256 penuh: ${detail.payloadHash}`}
            >
              <Fingerprint className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              {formatShortHash(detail.payloadHash)}
            </span>
          </div>
        </div>

        <div
          id="g4-confirm-desc"
          className="mt-3 flex items-start gap-2.5 rounded-2xl bg-warn-surface p-3.5 text-xs leading-relaxed text-foreground"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden="true" />
          <p>
            Pastikan <strong>rekening tujuan pemasok sudah terverifikasi</strong>. Pencairan G4
            memerlukan <strong>persetujuan ganda (Kepala SPPG + Perwakilan Mitra)</strong> dan tidak
            dapat dibatalkan setelah dieksekusi.
          </p>
        </div>

        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button ref={cancelButtonRef} variant="secondary" disabled={busy} onClick={onCancel}>
            Batal
          </Button>
          <Button variant="danger" disabled={busy} onClick={onConfirm}>
            {busy ? 'Menyimpan...' : 'Ya, Konfirmasi Pembayaran G4'}
          </Button>
        </div>
      </div>
    </div>
  );
}
