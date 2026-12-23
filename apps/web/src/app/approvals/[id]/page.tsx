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
  CheckCircle2,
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

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ApiError, decideApproval, fetchApprovalDetail, probeApprovalDecisionRaw } from '@/lib/api';
import { getSession, ROLE_LABELS, subscribeSession } from '@/lib/auth';

function getServerSnapshot(): null {
  return null;
}

const GATE_CONSEQUENCE: Readonly<Record<ApprovalGate, string>> = {
  G1: 'Menyetujui akan mengirim seluruh draf PO di bawah ke portal pemasok dan mengikat komitmen pagu periode.',
  G2: 'Menyetujui akan mencatat pengecualian aturan secara tertulis dan memasukkannya otomatis ke laporan periode.',
  G3: 'Menyetujui akan mengirim usulan retur atau pemotongan tagihan ke pemasok terkait.',
  G4: 'Menyetujui akan menjadwalkan pembayaran ke rekening terverifikasi pemasok setelah kedua pihak (Kepala SPPG + Mitra) setuju.',
  G5: 'Menyetujui akan mengunci laporan periode secara permanen; data periode tidak dapat diubah lagi setelah dikunci.',
};

interface ProbeResult {
  readonly label: string;
  readonly status: number;
  readonly code: string;
  readonly message: string;
}

export default function ApprovalDetailPage() {
  const params = useParams<{ id: string }>();
  const approvalId = params.id;
  const session = useSyncExternalStore(subscribeSession, getSession, getServerSnapshot);

  const [detail, setDetail] = useState<ApprovalDetail | null>(null);
  const [loading, setLoading] = useState(true);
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
            ? `Keputusan tercatat. Masih menunggu persetujuan: ${result.awaitingRoles.map((r) => ROLE_LABELS[r]).join(', ')}.`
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
      <Card className="mx-auto max-w-lg bg-surface">
        <CardHeader>
          <CardTitle>Masuk untuk Meninjau Kartu Persetujuan</CardTitle>
          <CardDescription>
            Halaman ini dioptimalkan untuk layar HP 360px bagi Kepala SPPG dan Mitra.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Link
            href="/login"
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            Masuk Peran Demo
          </Link>
        </CardContent>
      </Card>
    );
  }

  if (loading && !detail) {
    return (
      <div className="mx-auto max-w-lg space-y-4">
        <div className="h-80 animate-pulse rounded-card border border-border bg-muted/60" />
      </div>
    );
  }

  if (!detail) {
    return (
      <Card className="mx-auto max-w-lg bg-surface">
        <CardHeader>
          <CardTitle>Persetujuan Tidak Ditemukan</CardTitle>
          <CardDescription>{feedback?.text ?? 'Data tidak tersedia.'}</CardDescription>
        </CardHeader>
        <CardContent>
          <Link href="/approvals" className="text-sm font-medium text-primary hover:underline">
            ← Kembali ke Antrean
          </Link>
        </CardContent>
      </Card>
    );
  }

  const isPending = detail.status === 'PENDING';
  const userCanDecideRole = detail.requiredRoles.includes(session.user.role);
  const alreadyDecidedByRole = detail.decisions.some((d) => d.role === session.user.role);

  return (
    <div className="mx-auto max-w-lg space-y-4">
      <Link
        href="/approvals"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
        Kembali ke Antrean Persetujuan
      </Link>

      {/* Primary Mobile-First 1-Screen Approval Card (NFR-7) */}
      <Card className="overflow-hidden border-border bg-surface shadow-sm">
        <div className="border-b border-border bg-muted/40 px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Badge
              variant={
                detail.status === 'PENDING'
                  ? 'warn'
                  : detail.status === 'APPROVED' || detail.status === 'CONSUMED'
                    ? 'pass'
                    : 'fail'
              }
            >
              {detail.gate} · {detail.status}
            </Badge>
            <span
              className="inline-flex items-center gap-1 rounded-md border border-border bg-surface px-2 py-0.5 font-mono text-xs text-foreground"
              title={`SHA-256 penuh: ${detail.payloadHash}`}
            >
              <Fingerprint className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              {formatShortHash(detail.payloadHash)}
            </span>
          </div>

          <h1 className="mt-3 text-lg leading-snug font-semibold text-foreground">
            {detail.summary}
          </h1>

          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              Berlaku s.d. <span className="tabular">{formatWib(detail.expiresAt)}</span>
            </span>
          </div>
        </div>

        <CardContent className="space-y-4 p-5">
          {/* Key Figures from Payload */}
          <div className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-muted/30 p-3.5">
            <div>
              <p className="text-xs text-muted-foreground">Total Nilai</p>
              <p className="tabular mt-0.5 text-base font-semibold text-foreground">
                {formatRupiah(detail.payload.grandTotalRupiah)}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Jumlah Pemasok / PO</p>
              <p className="tabular mt-0.5 text-base font-semibold text-foreground">
                {detail.payload.orderCount} PO · Aturan v{detail.payload.ruleConfigVersion}
              </p>
            </div>
          </div>

          {/* Agent Reason + Compliance Verdict */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Alasan Agen &amp; Kepatuhan
              </p>
              {detail.context.complianceVerdict ? (
                <Badge
                  variant={detail.context.complianceVerdict === 'PASS' ? 'pass' : 'fail'}
                  className="px-2 py-0.5 text-xs"
                >
                  Aturan: {detail.context.complianceVerdict}
                </Badge>
              ) : null}
            </div>
            <p className="text-sm leading-relaxed text-foreground">{detail.agentReason}</p>
            {detail.context.failedRuleCodes.length > 0 ? (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {detail.context.failedRuleCodes.map((code) => (
                  <Badge key={code} variant="fail" className="px-2 py-0.5 text-xs">
                    {code}
                  </Badge>
                ))}
              </div>
            ) : null}
          </div>

          {/* Explicit Consequence Notice (NFR-7) */}
          <div className="flex items-start gap-2.5 rounded-xl border border-warn/30 bg-warn-surface/60 p-3 text-xs text-foreground">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden="true" />
            <p>
              <strong>Akibat jika disetujui:</strong> {GATE_CONSEQUENCE[detail.gate]}
            </p>
          </div>

          {/* Approver Roles Tracker (handles single & dual-approver G4) */}
          <div className="space-y-2">
            <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Penyetuju Wajib
            </p>
            <div className="space-y-1.5">
              {detail.requiredRoles.map((role) => {
                const match = detail.decisions.find((d) => d.role === role);
                return (
                  <div
                    key={role}
                    className="flex items-center justify-between rounded-lg border border-border px-3 py-2 text-xs"
                  >
                    <span className="font-medium text-foreground">{ROLE_LABELS[role]}</span>
                    {match ? (
                      <Badge
                        variant={match.decision === 'APPROVE' ? 'pass' : 'fail'}
                        className="px-2 py-0.5 text-[11px]"
                      >
                        {match.decision} · {formatWib(match.createdAt)}
                      </Badge>
                    ) : (
                      <Badge variant="neutral" className="px-2 py-0.5 text-[11px]">
                        Menunggu
                      </Badge>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Feedback Banner */}
          {feedback ? (
            <div
              role="alert"
              className={`rounded-xl border px-3.5 py-2.5 text-xs ${
                feedback.kind === 'pass'
                  ? 'border-pass/30 bg-pass-surface text-pass'
                  : 'border-fail/30 bg-fail-surface text-fail'
              }`}
            >
              {feedback.text}
            </div>
          ) : null}

          {/* Decision Actions */}
          {isPending ? (
            <div className="space-y-3 border-t border-border pt-4">
              {!userCanDecideRole ? (
                <p className="text-xs text-muted-foreground">
                  Anda masuk sebagai <strong>{ROLE_LABELS[session.user.role]}</strong>. Anda tetap
                  bisa menekan tombol di bawah untuk menguji penolakan <code>403</code> dari backend
                  (maker ≠ checker).
                </p>
              ) : alreadyDecidedByRole ? (
                <p className="text-xs text-pass">
                  Peran Anda sudah memberikan keputusan pada gerbang ini.
                </p>
              ) : null}

              {rejectMode ? (
                <div className="space-y-2.5">
                  <label htmlFor="reject-reason" className="block text-xs font-medium text-foreground">
                    Alasan penolakan (wajib, min. {REJECTION_REASON_MIN_LENGTH} karakter — dipakai
                    agen untuk menyusun ulang):
                  </label>
                  <textarea
                    id="reject-reason"
                    rows={3}
                    value={reason}
                    onChange={(e) => {
                      setReason(e.target.value);
                    }}
                    placeholder="Contoh: Ganti pemasok cabai yang di atas HAP dengan pemasok lokal lain."
                    className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground"
                  />
                  <div className="grid grid-cols-2 gap-2.5">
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
                      {submitting === 'REJECT' ? 'Mengirim...' : 'Kirim Penolakan'}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2.5">
                  <Button
                    variant="danger-outline"
                    size="lg"
                    disabled={submitting !== null}
                    onClick={() => {
                      setRejectMode(true);
                    }}
                  >
                    <XCircle className="h-4 w-4" aria-hidden="true" />
                    Tolak
                  </Button>
                  <Button
                    variant="primary"
                    size="lg"
                    disabled={submitting !== null}
                    onClick={() => {
                      void handleDecide('APPROVE');
                    }}
                  >
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    {submitting === 'APPROVE' ? 'Menyimpan...' : 'Setujui'}
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-2 rounded-xl border border-border bg-muted/40 px-3.5 py-2.5 text-xs text-muted-foreground">
              <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>
                Gerbang sudah berstatus <strong>{detail.status}</strong>
                {detail.consumedByTool ? ` (dipakai oleh ${detail.consumedByTool})` : ''}.
              </span>
            </div>
          )}

          {/* Expandable PO Line Details (Native HTML details) */}
          <details className="rounded-xl border border-border bg-muted/20">
            <summary className="flex cursor-pointer list-none items-center justify-between px-3.5 py-2.5 text-xs font-medium text-foreground">
              <span>Rincian {detail.payload.orders.length} Rancangan PO</span>
              <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            </summary>
            <div className="divide-y divide-border border-t border-border px-3.5 py-2 text-xs">
              {detail.payload.orders.map((order) => (
                <div key={order.poDraftId} className="py-2.5">
                  <div className="flex items-center justify-between gap-2 font-medium text-foreground">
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
        </CardContent>
      </Card>

      {/* T-45 Jury Integrity Test Panel */}
      <details className="rounded-card border border-border bg-surface shadow-xs">
        <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-3.5 text-xs font-semibold text-foreground">
          <span className="inline-flex items-center gap-2">
            <FlaskConical className="h-4 w-4 text-primary" aria-hidden="true" />
            Mode Uji Juri (T-45): Buktikan Penolakan Backend
          </span>
          <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        </summary>
        <div className="space-y-3 border-t border-border px-5 py-4 text-xs">
          <p className="text-muted-foreground">
            Mengirim permintaan langsung ke <code>POST /api/v1/approvals/:id/decision</code> dengan
            hash diubah atau tanpa otorisasi untuk membuktikan gerbang ditegakkan di backend, bukan
            di UI.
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
            <div className="rounded-lg border border-fail/30 bg-fail-surface p-3 text-fail">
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
