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
import { formatApprovalStatusLabel } from '@/lib/labels';

const getServerSnapshot = (): null => null;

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
      const actionText = decision === 'APPROVE' ? 'Persetujuan' : 'Penolakan';
      setFeedback({
        kind: 'pass',
        text: awaiting
          ? `Keputusan tercatat. Menunggu ${awaiting}.`
          : `${actionText} berhasil disimpan. Status: ${formatApprovalStatusLabel(result.status)}.`,
      });
      await loadDetail();
      return true;
    } catch (err) {
      setFeedback(
        err instanceof ApiError
          ? { kind: 'fail', code: err.code, text: `${err.message} (HTTP ${String(err.status)})` }
          : { kind: 'fail', text: 'Gagal mengirim keputusan ke server.' },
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
      <div className="mx-auto max-w-[440px] rounded-3xl border border-border bg-surface p-6 text-center">
        <h1 className="text-lg font-semibold tracking-[-0.02em]">
          Masuk untuk Meninjau Persetujuan
        </h1>
        <p className="mt-1.5 text-sm text-muted-foreground">
          Kartu ini dirancang untuk ditinjau cepat oleh Kepala SPPG dan Perwakilan Mitra dari
          ponsel.
        </p>
        <Link
          href="/login"
          className="mt-5 inline-flex h-10 items-center rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
        >
          Masuk Demo
        </Link>
      </div>
    );
  }

  if (loading && !detail) {
    return (
      <div className="mx-auto max-w-[440px] space-y-4">
        <div className="h-44 animate-pulse rounded-[22px] bg-grouped" />
        <div className="h-52 animate-pulse rounded-2xl bg-grouped" />
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="mx-auto max-w-[440px] rounded-2xl border border-border bg-surface p-6">
        <p className="font-semibold text-foreground">Persetujuan Tidak Ditemukan</p>
        <p className="mt-1 text-sm text-muted-foreground">{feedback?.text ?? 'Data tidak ada.'}</p>
        <Link href="/approvals" className="mt-4 inline-block text-xs font-semibold text-primary">
          ← Kembali ke Daftar Persetujuan
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[440px] space-y-4">
      <Link
        href="/approvals"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        Daftar Persetujuan
      </Link>
      <WalletPassCard detail={detail} />
      <div className="space-y-3 rounded-3xl bg-grouped/80 p-3.5">
        <ApprovalSummaryPanels detail={detail} />
        <DecisionPanel
          detail={detail}
          userRole={session.user.role}
          submitting={submitting}
          feedback={feedback}
          onRequestApprove={handleRequestApprove}
          onSubmitReject={(text) => submitDecision('REJECT', text)}
          onReload={() => void loadDetail(true)}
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
        onConfirm={() => void submitDecision('APPROVE')}
      />
      <JuryProbePanel
        approvalId={detail.id}
        payloadHash={detail.payloadHash}
        accessToken={session.accessToken}
      />
    </div>
  );
}
