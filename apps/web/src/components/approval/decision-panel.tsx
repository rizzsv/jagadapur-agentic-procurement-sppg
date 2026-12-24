'use client';

import {
  formatWib,
  REJECTION_REASON_MIN_LENGTH,
  type ApprovalDetail,
  type UserRole,
} from '@dapurjaga/shared';
import { RefreshCw, ShieldCheck, XCircle } from 'lucide-react';
import { useState } from 'react';

import { SlideToApprove } from '@/components/approval/slide-to-approve';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ROLE_LABELS } from '@/lib/auth';
import { formatApprovalStatusLabel } from '@/lib/labels';

export interface DecisionFeedback {
  readonly kind: 'pass' | 'fail';
  readonly text: string;
  readonly code?: string;
}

interface DecisionPanelProps {
  readonly detail: ApprovalDetail;
  readonly userRole: UserRole;
  readonly submitting: 'APPROVE' | 'REJECT' | null;
  readonly feedback: DecisionFeedback | null;
  readonly onRequestApprove: () => void;
  readonly onSubmitReject: (reason: string) => Promise<boolean>;
  readonly onReload: () => void;
}

export function isHashMismatchFeedback(feedback: DecisionFeedback | null): boolean {
  return feedback?.kind === 'fail' && feedback.code === 'APPROVAL_HASH_MISMATCH';
}

export function DecisionPanel(props: DecisionPanelProps) {
  const { detail, userRole, submitting, feedback } = props;
  const [rejectMode, setRejectMode] = useState(false);
  const [reason, setReason] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const isPending = detail.status === 'PENDING';
  const userCanDecideRole = detail.requiredRoles.includes(userRole);
  const activeFeedback = localError ? { kind: 'fail' as const, text: localError } : feedback;
  const showReloadButton = !localError && isHashMismatchFeedback(feedback);

  async function handleRejectSubmit(): Promise<void> {
    const trimmed = reason.trim();
    if (trimmed.length < REJECTION_REASON_MIN_LENGTH) {
      setLocalError(
        `Alasan penolakan minimal ${String(REJECTION_REASON_MIN_LENGTH)} karakter agar agen bisa menyusun ulang.`,
      );
      return;
    }
    setLocalError(null);
    const ok = await props.onSubmitReject(trimmed);
    if (ok) {
      setRejectMode(false);
      setReason('');
    }
  }

  return (
    <>
      <div className="divide-y divide-border overflow-hidden rounded-2xl bg-surface">
        {detail.requiredRoles.map((role) => {
          const match = detail.decisions.find((d) => d.role === role);
          return (
            <div key={role} className="flex items-center justify-between px-4 py-3 text-xs">
              <span className="font-semibold text-foreground">{ROLE_LABELS[role]}</span>
              {match ? (
                <Badge
                  variant={match.decision === 'APPROVE' ? 'pass' : 'fail'}
                  className="border-none px-2 py-0.5 text-[11px]"
                >
                  {match.decision === 'APPROVE' ? 'Disetujui' : 'Ditolak'} ·{' '}
                  {formatWib(match.createdAt)}
                </Badge>
              ) : (
                <span className="text-muted-foreground">Menunggu</span>
              )}
            </div>
          );
        })}
      </div>

      {activeFeedback ? (
        <div
          role="alert"
          className={`space-y-2.5 rounded-2xl px-4 py-3 text-xs font-medium ${
            activeFeedback.kind === 'pass'
              ? 'bg-pass-surface text-pass'
              : 'bg-fail-surface text-fail'
          }`}
        >
          <p>{activeFeedback.text}</p>
          {showReloadButton ? (
            <Button variant="secondary" size="sm" onClick={props.onReload}>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Muat ulang kartu
            </Button>
          ) : null}
        </div>
      ) : null}

      {isPending ? (
        <div className="space-y-2.5 pt-1">
          {!userCanDecideRole ? (
            <p className="px-1 text-[11.5px] text-muted-foreground">
              Masuk sebagai <strong>{ROLE_LABELS[userRole]}</strong>. Menekan tombol akan
              membuktikan penolakan <code>403</code> backend (maker ≠ checker).
            </p>
          ) : null}

          {rejectMode ? (
            <div className="space-y-2.5 rounded-2xl bg-surface p-3.5">
              <label
                htmlFor="reject-reason"
                className="block text-xs font-semibold text-foreground"
              >
                Alasan penolakan (min. {REJECTION_REASON_MIN_LENGTH} karakter):
              </label>
              <textarea
                id="reject-reason"
                rows={3}
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                }}
                placeholder="Contoh: Ganti pemasok cabai yang di atas HAP dengan pemasok lokal."
                className="w-full rounded-xl border border-border bg-grouped px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground"
              />
              <div className="grid grid-cols-2 gap-2">
                <Button
                  variant="secondary"
                  onClick={() => {
                    setRejectMode(false);
                    setLocalError(null);
                  }}
                >
                  Batal
                </Button>
                <Button
                  variant="danger"
                  disabled={submitting !== null}
                  onClick={() => {
                    void handleRejectSubmit();
                  }}
                >
                  <XCircle className="h-4 w-4" aria-hidden="true" />
                  {submitting === 'REJECT' ? 'Mengirim...' : 'Tolak'}
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5 [container-type:inline-size]">
              <SlideToApprove
                label={detail.gate === 'G4' ? 'Geser untuk Konfirmasi G4' : 'Geser untuk Setujui'}
                busyLabel="Menyimpan keputusan..."
                disabled={submitting !== null}
                busy={submitting === 'APPROVE'}
                onConfirm={props.onRequestApprove}
              />
              <Button
                variant="danger-outline"
                size="md"
                className="w-full"
                disabled={submitting !== null}
                onClick={() => {
                  setRejectMode(true);
                }}
              >
                <XCircle className="h-4 w-4" aria-hidden="true" />
                Tolak dengan Alasan (Agen Menyusun Ulang)
              </Button>
            </div>
          )}
        </div>
      ) : (
        <div className="flex items-center gap-2 rounded-2xl bg-surface px-4 py-3 text-xs text-muted-foreground">
          <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
          <span>
            Gerbang selesai dengan status{' '}
            <strong>{formatApprovalStatusLabel(detail.status)}</strong>.
          </span>
        </div>
      )}
    </>
  );
}
