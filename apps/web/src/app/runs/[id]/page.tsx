'use client';

import {
  formatShortHash,
  formatWib,
  isTerminalAgentEvent,
  type AgentEvent,
  type AgentPlan,
  type AgentRunDetail,
  type UserRole,
} from '@dapurjaga/shared';
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  Clock,
  Fingerprint,
  ListChecks,
  Loader2,
  Play,
  ShieldAlert,
  Wrench,
  XCircle,
} from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ApiError, fetchAgentRun } from '@/lib/api';
import { getSession, ROLE_LABELS, subscribeSession } from '@/lib/auth';
import { streamAgentEvents } from '@/lib/sse';

function getServerSnapshot(): null {
  return null;
}

interface TimelineStep {
  readonly sequence: number;
  readonly toolName: string;
  readonly status: 'running' | 'ok' | 'error';
  readonly summary: string;
  readonly durationMs: number | null;
  readonly errorCode: string | null;
  readonly at: string;
}

interface GateBanner {
  readonly approvalId: string;
  readonly gate: string;
  readonly summary: string;
  readonly payloadHash: string;
  readonly expiresAt: string;
  readonly requiredRoles: readonly UserRole[];
  readonly decided?: {
    readonly status: string;
    readonly decision: string;
    readonly decidedByRole: UserRole;
    readonly reason: string | null;
  };
}

type StreamState = 'connecting' | 'streaming' | 'polling' | 'waiting_gate' | 'closed' | 'error';

export default function AgentRunPage() {
  const params = useParams<{ id: string }>();
  const runId = params.id;
  const isDemo = runId === 'demo';
  const session = useSyncExternalStore(subscribeSession, getSession, getServerSnapshot);

  const [runDetail, setRunDetail] = useState<AgentRunDetail | null>(null);
  const [plan, setPlan] = useState<AgentPlan | null>(null);
  const [promptVersion, setPromptVersion] = useState<string | null>(null);
  const [steps, setSteps] = useState<readonly TimelineStep[]>([]);
  const [gateBanner, setGateBanner] = useState<GateBanner | null>(null);
  const [terminalNote, setTerminalNote] = useState<{
    readonly kind: 'pass' | 'warn' | 'fail';
    readonly title: string;
    readonly body: string;
  } | null>(null);
  const [streamState, setStreamState] = useState<StreamState>('connecting');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [replayNonce, setReplayNonce] = useState(0);
  const lastEventIdRef = useRef<string | null>(null);

  const applyEvent = useCallback((event: AgentEvent) => {
    switch (event.event) {
      case 'plan.created': {
        setPlan(event.plan);
        setPromptVersion(event.promptVersion);
        break;
      }
      case 'step.started': {
        setSteps((prev) => {
          if (prev.some((s) => s.sequence === event.sequence)) return prev;
          return [
            ...prev,
            {
              sequence: event.sequence,
              toolName: event.toolName,
              status: 'running',
              summary: 'Sedang memanggil tool...',
              durationMs: null,
              errorCode: null,
              at: event.at,
            },
          ];
        });
        break;
      }
      case 'step.completed': {
        setSteps((prev) => {
          const nextStep: TimelineStep = {
            sequence: event.sequence,
            toolName: event.toolName,
            status: event.ok ? 'ok' : 'error',
            summary: event.summary,
            durationMs: event.durationMs,
            errorCode: event.errorCode,
            at: event.at,
          };
          const exists = prev.some((s) => s.sequence === event.sequence);
          return exists
            ? prev.map((s) => (s.sequence === event.sequence ? nextStep : s))
            : [...prev, nextStep];
        });
        break;
      }
      case 'approval.requested': {
        setStreamState('waiting_gate');
        setGateBanner({
          approvalId: event.approvalId,
          gate: event.gate,
          summary: event.summary,
          payloadHash: event.payloadHash,
          expiresAt: event.expiresAt,
          requiredRoles: event.requiredRoles,
        });
        break;
      }
      case 'approval.decided': {
        setGateBanner((prev) =>
          prev
            ? {
                ...prev,
                decided: {
                  status: event.status,
                  decision: event.decision,
                  decidedByRole: event.decidedByRole,
                  reason: event.reason,
                },
              }
            : null,
        );
        break;
      }
      case 'run.completed': {
        setTerminalNote({
          kind: 'pass',
          title: `Selesai (${String(event.toolCallCount)} panggilan tool)`,
          body: event.summary,
        });
        setStreamState('closed');
        break;
      }
      case 'run.failed': {
        setTerminalNote({
          kind: 'fail',
          title: `Gagal (${event.errorCode})`,
          body: event.errorMessage,
        });
        setStreamState('closed');
        break;
      }
      case 'run.stopped': {
        setTerminalNote({
          kind: 'warn',
          title: `Dihentikan (${String(event.toolCallCount)} panggilan tool)`,
          body: event.reason,
        });
        setStreamState('closed');
        break;
      }
    }
  }, []);

  useEffect(() => {
    if (!isDemo && !session) {
      setStreamState('error');
      return;
    }

    const controller = new AbortController();
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let reachedTerminal = false;

    setPlan(null);
    setSteps([]);
    setGateBanner(null);
    setTerminalNote(null);
    setErrorMessage(null);
    setStreamState('connecting');
    lastEventIdRef.current = null;

    async function hydrateRunDetail(token: string): Promise<void> {
      try {
        const detail = await fetchAgentRun(token, runId, controller.signal);
        setRunDetail(detail);
        if (detail.plan) setPlan(detail.plan);
        setPromptVersion(detail.promptVersion);
        if (detail.steps.length > 0) {
          setSteps(
            detail.steps
              .filter((s) => s.toolName !== null)
              .map((s) => ({
                sequence: s.sequence,
                toolName: s.toolName ?? s.type,
                status: s.ok ? 'ok' : 'error',
                summary: s.summary,
                durationMs: s.durationMs,
                errorCode: s.errorCode,
                at: s.at,
              })),
          );
        }
      } catch (err) {
        if (!controller.signal.aborted && err instanceof ApiError) {
          setErrorMessage(`${err.code}: ${err.message}`);
        }
      }
    }

    async function connectStream(): Promise<void> {
      if (!isDemo && session) {
        await hydrateRunDetail(session.accessToken);
      }

      const streamPath = isDemo
        ? '/api/v1/demo/agent-run-sample/stream'
        : `/api/v1/agent-runs/${encodeURIComponent(runId)}/stream`;

      try {
        await streamAgentEvents({
          path: streamPath,
          token: isDemo ? null : (session?.accessToken ?? null),
          lastEventId: lastEventIdRef.current,
          signal: controller.signal,
          onOpen: () => {
            setStreamState('streaming');
          },
          onEvent: (event, eventId) => {
            if (eventId) lastEventIdRef.current = eventId;
            applyEvent(event);
            if (isTerminalAgentEvent(event)) {
              reachedTerminal = true;
            }
          },
        });
        if (!reachedTerminal && !controller.signal.aborted) {
          setStreamState((prev) => (prev === 'waiting_gate' ? 'waiting_gate' : 'closed'));
        }
      } catch (err) {
        if (controller.signal.aborted) return;

        if (!isDemo && session) {
          // Fallback to 2-second polling when SSE drops (FRONTEND.md §4).
          setStreamState('polling');
          pollTimer = setInterval(() => {
            void hydrateRunDetail(session.accessToken);
          }, 2000);
        } else {
          setStreamState('error');
          setErrorMessage(
            err instanceof Error
              ? `${err.message}. Pastikan API jalan dengan DEMO_ENDPOINTS=true.`
              : 'Gagal membuka stream SSE.',
          );
        }
      }
    }

    void connectStream();

    return () => {
      controller.abort();
      if (pollTimer) clearInterval(pollTimer);
    };
  }, [isDemo, runId, session, replayNonce, applyEvent]);

  if (!isDemo && !session) {
    return (
      <Card className="bg-surface">
        <CardHeader>
          <CardTitle>Login Diperlukan untuk Melihat Run Ini</CardTitle>
          <CardDescription>
            Stream agen terautentikasi menggunakan header Bearer JWT. Masuk dengan peran demo dulu,
            atau buka rekaman contoh tanpa login.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-3">
          <Link
            href="/login"
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            Masuk Demo
          </Link>
          <Link
            href="/runs/demo"
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-surface px-4 text-sm font-medium text-foreground hover:bg-muted"
          >
            Buka Rekaman Contoh (SSE)
          </Link>
        </CardContent>
      </Card>
    );
  }

  const complianceSteps = steps.filter((s) => s.toolName === 'check_compliance');
  const hadComplianceFail = complianceSteps.some(
    (s) => s.status === 'error' || /gagal|melanggar|ditolak|fail/i.test(s.summary),
  );
  const lastComplianceStep = complianceSteps.at(-1) ?? null;
  const selfRecoveredCompliance =
    hadComplianceFail &&
    lastComplianceStep?.status === 'ok' &&
    !/gagal|melanggar|ditolak|fail/i.test(lastComplianceStep.summary);

  const streamBadge: { variant: 'pass' | 'warn' | 'fail' | 'neutral'; label: string } =
    streamState === 'streaming'
      ? { variant: 'pass', label: 'SSE Aktif' }
      : streamState === 'waiting_gate'
        ? { variant: 'warn', label: 'Menunggu Persetujuan Manusia' }
        : streamState === 'polling'
          ? { variant: 'warn', label: 'Polling 2 detik (fallback)' }
          : streamState === 'error'
            ? { variant: 'fail', label: 'Koneksi Terputus' }
            : streamState === 'closed'
              ? { variant: 'neutral', label: 'Selesai' }
              : { variant: 'neutral', label: 'Menghubungkan...' };

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={streamBadge.variant}>{streamBadge.label}</Badge>
            {promptVersion ? (
              <Badge variant="neutral" className="text-xs">
                Prompt {promptVersion}
              </Badge>
            ) : null}
          </div>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-foreground">
            {isDemo ? 'Rekaman Alur Agen (Golden SSE)' : `Panel Eksekusi Agen`}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {runDetail?.goal ??
              'Menampilkan rencana langkah sebelum eksekusi, setiap pemanggilan tool, dan titik berhenti gerbang manusia.'}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            size="md"
            onClick={() => {
              setReplayNonce((n) => n + 1);
            }}
          >
            <Play className="h-4 w-4" aria-hidden="true" />
            Putar Ulang Stream
          </Button>
          {!isDemo ? (
            <Link
              href={`/audit/${runId}`}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-border bg-surface px-4 text-sm font-medium text-foreground hover:bg-muted"
            >
              Lihat Jejak Audit
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          ) : null}
        </div>
      </div>

      {errorMessage ? (
        <div
          role="alert"
          className="rounded-xl border border-fail/30 bg-fail-surface px-4 py-3 text-sm text-fail"
        >
          {errorMessage}
        </div>
      ) : null}

      {/* Human Approval Gate Banner */}
      {gateBanner ? (
        <Card className="border-warn/40 bg-warn-surface/60">
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-5 w-5 text-warn" aria-hidden="true" />
                <CardTitle className="text-base">
                  Agen Berhenti di Gerbang {gateBanner.gate}
                </CardTitle>
              </div>
              <Badge variant={gateBanner.decided ? 'pass' : 'warn'}>
                {gateBanner.decided ? gateBanner.decided.status : 'Menunggu Persetujuan'}
              </Badge>
            </div>
            <CardDescription className="text-foreground/90">{gateBanner.summary}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5 font-mono">
                <Fingerprint className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                Hash: {formatShortHash(gateBanner.payloadHash)}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                Kedaluwarsa: <span className="tabular">{formatWib(gateBanner.expiresAt)}</span>
              </span>
              <span>
                Penyetuju: {gateBanner.requiredRoles.map((r) => ROLE_LABELS[r]).join(' + ')}
              </span>
            </div>

            {gateBanner.decided ? (
              <p className="rounded-lg border border-border bg-surface px-3 py-2 text-xs text-foreground">
                Keputusan: <strong>{gateBanner.decided.decision}</strong> oleh{' '}
                {ROLE_LABELS[gateBanner.decided.decidedByRole]}
                {gateBanner.decided.reason ? ` — "${gateBanner.decided.reason}"` : ''}
              </p>
            ) : (
              <div className="flex flex-wrap gap-2 pt-1">
                <Link
                  href={isDemo ? '/approvals' : `/approvals/${gateBanner.approvalId}`}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-xs font-medium text-primary-foreground hover:bg-primary/90"
                >
                  Buka Kartu Persetujuan {gateBanner.gate}
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      {terminalNote ? (
        <div
          className={`rounded-xl border px-4 py-3.5 text-sm ${
            terminalNote.kind === 'pass'
              ? 'border-pass/30 bg-pass-surface text-pass'
              : terminalNote.kind === 'fail'
                ? 'border-fail/30 bg-fail-surface text-fail'
                : 'border-warn/30 bg-warn-surface text-warn'
          }`}
        >
          <p className="font-semibold">{terminalNote.title}</p>
          <p className="mt-1 text-foreground/90">{terminalNote.body}</p>
        </div>
      ) : null}

      {/* Two-Column Operational Layout: Plan (left) + Live Tool Calls (right) */}
      <div className="grid gap-5 lg:grid-cols-12">
        <Card className="bg-surface lg:col-span-5">
          <CardHeader>
            <div className="flex items-center gap-2">
              <ListChecks className="h-4 w-4 text-primary" aria-hidden="true" />
              <CardTitle className="text-base">Rencana Langkah Agen</CardTitle>
            </div>
            <CardDescription>
              Diterbitkan sebelum tool pertama berjalan (task decomposition).
            </CardDescription>
          </CardHeader>
          <CardContent>
            {plan ? (
              <ol className="space-y-2.5">
                {plan.steps.map((step, index) => (
                  <li
                    key={step.id}
                    className="flex items-start gap-3 rounded-xl border border-border bg-muted/35 p-3"
                  >
                    <span className="tabular flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary-surface text-xs font-semibold text-primary">
                      {index + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-foreground">{step.tujuan}</p>
                      <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                        {step.tool ?? 'evaluasi internal'}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <div className="flex items-center gap-2 rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />
                Menunggu rencana langkah dari agen...
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="bg-surface lg:col-span-7">
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Wrench className="h-4 w-4 text-primary" aria-hidden="true" />
                <CardTitle className="text-base">Timeline Pemanggilan Tool</CardTitle>
              </div>
              <div className="flex items-center gap-1.5">
                {selfRecoveredCompliance ? (
                  <Badge variant="pass" className="border-none px-2.5 py-0.5 text-[11px]">
                    Pemulihan Aturan: Merah → Hijau
                  </Badge>
                ) : null}
                <Badge variant="neutral" className="tabular text-xs">
                  {steps.length} langkah
                </Badge>
              </div>
            </div>
            <CardDescription>
              Setiap aksi baca, perhitungan aturan R1–R10, dan pengajuan gerbang tercatat berurutan.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {steps.length === 0 ? (
              <div className="flex items-center gap-2 rounded-xl border border-dashed border-border p-5 text-sm text-muted-foreground">
                <Bot className="h-4 w-4 text-primary" aria-hidden="true" />
                Belum ada langkah tool yang diterima.
              </div>
            ) : (
              <ol className="space-y-2.5">
                {steps.map((step) => {
                  const isCompliance = step.toolName === 'check_compliance';
                  const complianceRed =
                    isCompliance &&
                    (step.status === 'error' || /gagal|melanggar|ditolak|fail/i.test(step.summary));
                  const complianceGreen = isCompliance && step.status === 'ok' && !complianceRed;

                  return (
                    <li
                      key={step.sequence}
                      className={`rounded-xl border p-3.5 transition-colors ${
                        complianceRed
                          ? 'border-fail/35 bg-fail-surface/70'
                          : complianceGreen
                            ? 'border-pass/35 bg-pass-surface/70'
                            : 'border-border bg-surface hover:bg-muted/30'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          {step.status === 'running' ? (
                            <Loader2
                              className="h-4 w-4 animate-spin text-warn"
                              aria-hidden="true"
                            />
                          ) : complianceRed || step.status === 'error' ? (
                            <XCircle className="h-4 w-4 text-fail" aria-hidden="true" />
                          ) : (
                            <CheckCircle2 className="h-4 w-4 text-pass" aria-hidden="true" />
                          )}
                          <span className="font-mono text-xs font-semibold text-foreground">
                            #{step.sequence} · {step.toolName}
                          </span>
                          {isCompliance ? (
                            <Badge
                              variant={complianceRed ? 'fail' : 'pass'}
                              className="border-none px-2 py-0.5 text-[10.5px]"
                            >
                              {complianceRed
                                ? 'Aturan R1–R10: Perlu Perbaikan'
                                : 'Aturan R1–R10: Lolos'}
                            </Badge>
                          ) : null}
                        </div>
                        <div className="flex items-center gap-2 text-xs text-muted-foreground">
                          {step.durationMs !== null ? (
                            <span className="tabular">{step.durationMs} ms</span>
                          ) : null}
                          {step.errorCode ? (
                            <Badge variant="fail" className="px-2 py-0.5 text-[11px]">
                              {step.errorCode}
                            </Badge>
                          ) : null}
                        </div>
                      </div>
                      <p className="mt-1.5 text-sm text-muted-foreground">{step.summary}</p>
                    </li>
                  );
                })}
              </ol>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
