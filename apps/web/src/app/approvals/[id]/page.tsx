'use client';

import type { ApprovalDetail } from '@dapurjaga/shared';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { DecisionPanel, type DecisionFeedback } from '@/components/approval/decision-panel';
import { G4ConfirmDialog } from '@/components/approval/g4-confirm-dialog';
import { JuryProbePanel } from '@/components/approval/jury-probe-panel';
import {
  ApprovalSummaryPanels,
  PoBreakdownDetails,
  WalletPassCard,
} from '@/components/approval/wallet-pass-card';
import { ApiError, decideApproval, fetchApprovalDetail } from '@/lib/api';
import { getSession, ROLE_LABELS, subscribeSession } from '@/lib/auth';

function getServerSnapshot(): null {
  return null;
}

export default function ApprovalDetailPage() {
  const { id: approvalId } = useParams<{ id: string }>();
  const session = useSyncExternalStore(subscribeSession, getSession, getServerSnapshot);

  const [detail, setDetail] = useState<ApprovalDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState<'APPROVE' | 'REJECT' | null>(null);
  const [g4ConfirmOpen, setG4ConfirmOpen] = useState(false);
  const [feedback, setFeedback] = useState<DecisionFeedback | null>(null);

  const loadDetail = useCallback(
    async (clearFeedback = false) => {
      if (!session) {
        setLoading(false);
        return;
      }
      setLoading(true);
      if (clearFeedback) setFeedback(null);
      try {
        setDetail(await fetchApprovalDetail(session.accessToken, approvalId));
      } catch (err) {
        setFeedback({
          kind: 'fail',
          ...(err instanceof ApiError ? { code: err.code } : {}),
          text:
            err instanceof ApiError
              ? `${err.code}: ${err.message}`
              : 'Gagal memuat detail persetujuan.',
        });
      } finally {
        setLoading(false);
      }
    },
    [session, approvalId],
  );

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  async function submitDecision(decision: 'APPROVE' | 'REJECT', reason?: string): Promise<boolean> {
    if (!session || !detail) return false;
    setSubmitting(decision);
    setFeedback(null);
    try {
      const result = await decideApproval(session.accessToken, detail.id, {
        decision,
        payloadHash: detail.payloadHash,
        ...(decision === 'REJECT' && reason ? { reason } : {}),
      });
      const awaiting = result.awaitingRoles.map((r) => ROLE_LABELS[r]).join(', ');
      setFeedback({
        kind: 'pass',
        text: awaiting
          ? `Keputusan tercatat. Menunggu: ${awaiting}.`
          : `Keputusan ${decision} berhasil disimpan. Status gerbang: ${result.status}.`,
      });
      await loadDetail();
      return true;
    } catch (err) {
      setFeedback(
        err instanceof ApiError
          ? {
              kind: 'fail',
              code: err.code,
              text: `Ditolak backend (HTTP ${String(err.status)} · ${err.code}): ${err.message}`,
            }
          : { kind: 'fail', text: 'Gagal mengirim keputusan ke backend.' },
      );
      return false;
    } finally {
      setG4ConfirmOpen(false);
      setSubmitting(null);
    }
  }

  function handleRequestApprove(): void {
    if (!detail) return;
    if (detail.gate === 'G4') {
      setG4ConfirmOpen(true);
      return;
    }
    void submitDecision('APPROVE');
  }

  if (!session) {
    return (
      <div className="mx-auto max-w-md rounded-3xl bg-grouped p-6 text-center">
        <h1 className="text-lg font-bold text-foreground">Masuk untuk Meninjau Kartu Gerbang</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Kartu ini dioptimalkan untuk layar HP 360px bagi Kepala SPPG &amp; Mitra.
        </p>
        <Link
          href="/login"
          className="mt-4 inline-flex h-10 items-center rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground"
        >
          Masuk Peran Demo
        </Link>
      </div>
    );
  }

  if (loading && !detail) {
    return (
      <div className="mx-auto max-w-md space-y-3">
        <div className="h-44 animate-pulse rounded-[24px] bg-grouped" />
        <div className="h-56 animate-pulse rounded-2xl bg-grouped" />
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="mx-auto max-w-md rounded-3xl bg-grouped p-6">
        <p className="font-semibold text-foreground">Persetujuan Tidak Ditemukan</p>
        <p className="mt-1 text-sm text-muted-foreground">{feedback?.text ?? 'Data tidak ada.'}</p>
        <Link href="/approvals" className="mt-4 inline-block text-xs font-semibold text-primary">
          ← Kembali ke Antrean
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md space-y-4">
      <Link
        href="/approvals"
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        Antrean Persetujuan
      </Link>
      <WalletPassCard detail={detail} />
      <div className="space-y-3 rounded-3xl bg-grouped p-3.5">
        <ApprovalSummaryPanels detail={detail} />
        <DecisionPanel
          detail={detail}
          userRole={session.user.role}
          submitting={submitting}
          feedback={feedback}
          onRequestApprove={handleRequestApprove}
          onSubmitReject={(text) => submitDecision('REJECT', text)}
          onReload={() => {
            void loadDetail(true);
          }}
        />
        <PoBreakdownDetails detail={detail} />
      </div>
      <G4ConfirmDialog
        open={g4ConfirmOpen && detail.gate === 'G4'}
        detail={detail}
        busy={submitting === 'APPROVE'}
        onCancel={() => {
          setG4ConfirmOpen(false);
        }}
        onConfirm={() => {
          void submitDecision('APPROVE');
        }}
      />
      <JuryProbePanel
        approvalId={detail.id}
        payloadHash={detail.payloadHash}
        accessToken={session.accessToken}
      />
    </div>
  );
}
