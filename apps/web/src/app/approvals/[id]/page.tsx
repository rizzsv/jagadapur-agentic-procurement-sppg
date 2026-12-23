'use client';

import {
  formatRupiah,
  formatShortHash,
  formatWib,
  REJECTION_REASON_MIN_LENGTH,
  type ApprovalDetail,
  type ApprovalGate,
} from '@dapurjaga/shared';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  Clock,
  Fingerprint,
  FlaskConical,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { SlideToApprove } from '@/components/approval/slide-to-approve';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ApiError, decideApproval, fetchApprovalDetail, probeApprovalDecisionRaw } from '@/lib/api';
import { getSession, ROLE_LABELS, subscribeSession } from '@/lib/auth';

function getServerSnapshot(): null {
  return null;
}

const GATE_CONSEQUENCE: Readonly<Record<ApprovalGate, string>> = {
  G1: 'Mengirim seluruh rancangan PO ke portal pemasok dan mengikat komitmen pagu periode.',
  G2: 'Mencatat pengecualian aturan secara tertulis dan memasukkannya otomatis ke laporan periode.',
  G3: 'Mengirim usulan retur atau pemotongan tagihan ke pemasok terkait.',
  G4: 'Menjadwalkan pembayaran ke rekening terverifikasi pemasok setelah Kepala SPPG + Mitra setuju.',
  G5: 'Mengunci laporan periode secara permanen; data tidak bisa diubah lagi sesudah dikunci.',
};

const WALLET_PASS_CLASS: Readonly<Record<ApprovalGate, string>> = {
  G1: 'wallet-pass-g1',
  G2: 'wallet-pass-g2',
  G3: 'wallet-pass-g3',
  G4: 'wallet-pass-g4',
  G5: 'wallet-pass-g5',
};

interface ProbeResult {
  readonly label: string;
  readonly status: number;
  readonly code: string;
  readonly message: string;
}

function formatRemainingTtl(expiresAtIso: string, nowMs: number): string {
  const diffSec = Math.floor((Date.parse(expiresAtIso) - nowMs) / 1000);
  if (Number.isNaN(diffSec) || diffSec <= 0) return 'Kedaluwarsa';
  const hours = Math.floor(diffSec / 3600);
  const minutes = Math.floor((diffSec % 3600) / 60);
  const seconds = diffSec % 60;
  return `Sisa ${String(hours)}j ${String(minutes).padStart(2, '0')}m ${String(seconds).padStart(2, '0')}d`;
}

export default function ApprovalDetailPage() {
  const params = useParams<{ id: string }>();
  const approvalId = params.id;
  const session = useSyncExternalStore(subscribeSession, getSession, getServerSnapshot);

  const [detail, setDetail] = useState<ApprovalDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [submitting, setSubmitting] = useState<'APPROVE' | 'REJECT' | null>(null);
  const [rejectMode, setRejectMode] = useState(false);
  const [reason, setReason] = useState('');
  const [feedback, setFeedback] = useState<{
    readonly kind: 'pass' | 'fail';
    readonly text: string;
  } | null>(null);
  const [probeResult, setProbeResult] = useState<ProbeResult | null>(null);
  const [probing, setProbing] = useState(false);

  const loadDetail = useCallback(async () => {
    if (!session) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const data = await fetchApprovalDetail(session.accessToken, approvalId);
      setDetail(data);
    } catch (err) {
      if (err instanceof ApiError) {
        setFeedback({ kind: 'fail', text: `${err.code}: ${err.message}` });
      } else {
        setFeedback({ kind: 'fail', text: 'Gagal memuat detail persetujuan.' });
      }
    } finally {
      setLoading(false);
    }
  }, [session, approvalId]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, []);

  async function handleDecide(decision: 'APPROVE' | 'REJECT'): Promise<void> {
    if (!session || !detail) return;
    if (decision === 'REJECT' && reason.trim().length < REJECTION_REASON_MIN_LENGTH) {
      setFeedback({
        kind: 'fail',
        text: `Alasan penolakan minimal ${String(REJECTION_REASON_MIN_LENGTH)} karakter agar agen bisa menyusun ulang.`,
      });
      return;
    }

    setSubmitting(decision);
    setFeedback(null);
    try {
      const result = await decideApproval(session.accessToken, detail.id, {
        decision,
        payloadHash: detail.payloadHash,
        ...(decision === 'REJECT' ? { reason: reason.trim() } : {}),
      });
      setFeedback({
        kind: 'pass',
        text:
          result.awaitingRoles.length > 0
            ? `Keputusan tercatat. Menunggu: ${result.awaitingRoles.map((r) => ROLE_LABELS[r]).join(', ')}.`
            : `Keputusan ${decision} berhasil disimpan. Status gerbang: ${result.status}.`,
      });
      setRejectMode(false);
      setReason('');
      await loadDetail();
    } catch (err) {
      if (err instanceof ApiError) {
        setFeedback({
          kind: 'fail',
          text: `Ditolak backend (HTTP ${String(err.status)} · ${err.code}): ${err.message}`,
        });
      } else {
        setFeedback({ kind: 'fail', text: 'Gagal mengirim keputusan ke backend.' });
      }
    } finally {
      setSubmitting(null);
    }
  }

  async function runJuryProbe(kind: 'tampered_hash' | 'no_token'): Promise<void> {
    if (!detail) return;
    setProbing(true);
    setProbeResult(null);
    try {
      const tamperedHash = detail.payloadHash.startsWith('0')
        ? `f${detail.payloadHash.slice(1)}`
        : `0${detail.payloadHash.slice(1)}`;
      const res = await probeApprovalDecisionRaw({
        approvalId: detail.id,
        token: kind === 'no_token' ? null : (session?.accessToken ?? null),
        decision: 'APPROVE',
        payloadHash: kind === 'tampered_hash' ? tamperedHash : detail.payloadHash,
      });
      setProbeResult({
        label:
          kind === 'tampered_hash'
            ? 'Kirim persetujuan dengan payloadHash yang diubah 1 karakter'
            : 'Kirim persetujuan tanpa token otorisasi',
        ...res,
      });
    } finally {
      setProbing(false);
    }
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

  const isPending = detail.status === 'PENDING';
  const userCanDecideRole = detail.requiredRoles.includes(session.user.role);

  return (
    <div className="mx-auto max-w-md space-y-4">
      <Link
        href="/approvals"
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        Antrean Persetujuan
      </Link>

      {/* Signature iOS Wallet Pass Card */}
      <div className={`rounded-[24px] p-5 text-white ${WALLET_PASS_CLASS[detail.gate]}`}>
        <div className="flex items-center justify-between gap-2">
          <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-semibold tracking-wide backdrop-blur-md">
            GERBANG {detail.gate} · {detail.status}
          </span>
          <span
            className="inline-flex items-center gap-1 rounded-full bg-black/20 px-2.5 py-0.5 font-mono text-[11px]"
            title={`SHA-256 penuh: ${detail.payloadHash}`}
          >
            <Fingerprint className="h-3 w-3" aria-hidden="true" />
            {formatShortHash(detail.payloadHash)}
          </span>
        </div>

        <p className="mt-4 text-xs text-white/75">Total Nilai Pengajuan</p>
        <p className="tabular mt-0.5 text-3xl font-bold tracking-[-0.03em]">
          {formatRupiah(detail.payload.grandTotalRupiah)}
        </p>

        <p className="mt-2 text-sm leading-snug font-medium text-white/95">{detail.summary}</p>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/15 pt-3 text-[11.5px] text-white/80">
          <span>
            {detail.payload.orderCount} PO · Aturan v{detail.payload.ruleConfigVersion}
          </span>
          <span
            className="inline-flex items-center gap-1 tabular"
            title={formatWib(detail.expiresAt)}
          >
            <Clock className="h-3 w-3" aria-hidden="true" />
            {isPending ? formatRemainingTtl(detail.expiresAt, nowMs) : formatWib(detail.expiresAt)}
          </span>
        </div>
      </div>

      {/* iOS Grouped Inset Container */}
      <div className="space-y-3 rounded-3xl bg-grouped p-3.5">
        {/* Agent Reason & Compliance */}
        <div className="rounded-2xl bg-surface p-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
              Alasan Agen
            </p>
            {detail.context.complianceVerdict ? (
              <Badge
                variant={detail.context.complianceVerdict === 'PASS' ? 'pass' : 'fail'}
                className="border-none px-2 py-0.5 text-[11px]"
              >
                R1–R10: {detail.context.complianceVerdict}
              </Badge>
            ) : null}
          </div>
          <p className="mt-1.5 text-[13px] leading-relaxed text-foreground">{detail.agentReason}</p>
          {detail.context.failedRuleCodes.length > 0 ? (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {detail.context.failedRuleCodes.map((code) => (
                <Badge key={code} variant="fail" className="border-none px-2 py-0.5 text-[11px]">
                  {code}
                </Badge>
              ))}
            </div>
          ) : null}
        </div>

        {/* Consequence Callout (NFR-7) */}
        <div className="flex items-start gap-2.5 rounded-2xl bg-warn-surface px-4 py-3 text-xs text-foreground">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden="true" />
          <p>
            <strong>Akibat jika disetujui:</strong> {GATE_CONSEQUENCE[detail.gate]}
          </p>
        </div>

        {/* Required Approvers Inset Cells */}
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
                    {match.decision} · {formatWib(match.createdAt)}
                  </Badge>
                ) : (
                  <span className="text-muted-foreground">Menunggu</span>
                )}
              </div>
            );
          })}
        </div>

        {feedback ? (
          <div
            role="alert"
            className={`rounded-2xl px-4 py-3 text-xs font-medium ${
              feedback.kind === 'pass' ? 'bg-pass-surface text-pass' : 'bg-fail-surface text-fail'
            }`}
          >
            {feedback.text}
          </div>
        ) : null}

        {/* Tactile Apple Decision Controls */}
        {isPending ? (
          <div className="space-y-2.5 pt-1">
            {!userCanDecideRole ? (
              <p className="px-1 text-[11.5px] text-muted-foreground">
                Masuk sebagai <strong>{ROLE_LABELS[session.user.role]}</strong>. Menekan tombol akan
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
                    }}
                  >
                    Batal
                  </Button>
                  <Button
                    variant="danger"
                    disabled={submitting !== null}
                    onClick={() => {
                      void handleDecide('REJECT');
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
                  label="Geser untuk Setujui"
                  busyLabel="Menyimpan keputusan..."
                  disabled={submitting !== null}
                  busy={submitting === 'APPROVE'}
                  onConfirm={() => {
                    void handleDecide('APPROVE');
                  }}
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
              Gerbang selesai dengan status <strong>{detail.status}</strong>.
            </span>
          </div>
        )}

        {/* Expandable PO Breakdown */}
        <details className="overflow-hidden rounded-2xl bg-surface">
          <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 text-xs font-semibold text-foreground">
            <span>Rincian {detail.payload.orders.length} Rancangan PO</span>
            <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          </summary>
          <div className="divide-y divide-border border-t border-border px-4 py-2 text-xs">
            {detail.payload.orders.map((order) => (
              <div key={order.poDraftId} className="py-2.5">
                <div className="flex items-center justify-between gap-2 font-semibold text-foreground">
                  <span>
                    {order.number} · {order.supplierName}
                  </span>
                  <span className="tabular">{formatRupiah(order.totalRupiah)}</span>
                </div>
                <ul className="mt-1 space-y-0.5 text-muted-foreground">
                  {order.lines.map((line) => (
                    <li key={line.lineId} className="flex justify-between gap-2">
                      <span className="truncate">
                        {line.listingName ?? line.ingredientCode} ({line.quantity} {line.unit})
                      </span>
                      <span className="tabular shrink-0">{formatRupiah(line.lineTotalRupiah)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </details>
      </div>

      {/* T-45 Jury Integrity Probe */}
      <details className="overflow-hidden rounded-2xl border border-border bg-surface">
        <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 text-xs font-semibold text-foreground">
          <span className="inline-flex items-center gap-2">
            <FlaskConical className="h-4 w-4 text-primary" aria-hidden="true" />
            Mode Uji Juri (T-45): Buktikan Penolakan Backend
          </span>
          <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        </summary>
        <div className="space-y-3 border-t border-border px-4 py-3.5 text-xs">
          <p className="text-muted-foreground">
            Uji langsung bahwa backend menolak persetujuan jika hash diubah (<code>422</code>) atau
            tanpa token (<code>401</code>).
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={probing}
              onClick={() => {
                void runJuryProbe('tampered_hash');
              }}
            >
              Uji Hash Diubah (422)
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={probing}
              onClick={() => {
                void runJuryProbe('no_token');
              }}
            >
              Uji Tanpa Token (401)
            </Button>
          </div>
          {probeResult ? (
            <div className="rounded-xl bg-fail-surface p-3 text-fail">
              <p className="font-semibold">
                HTTP {probeResult.status} · {probeResult.code}
              </p>
              <p className="mt-0.5 text-foreground/90">{probeResult.label}</p>
              <p className="mt-1 text-foreground/80">{probeResult.message}</p>
            </div>
          ) : null}
        </div>
      </details>
    </div>
  );
}
