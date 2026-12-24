'use client';

import type { AgentEvent, AgentPlan, AgentRunDetail } from '@dapurjaga/shared';
import { useParams } from 'next/navigation';
import { useEffect, useReducer, useState, useSyncExternalStore } from 'react';

import {
  GateBanner,
  reduceGateBanner,
  TerminalNoteBanner,
  toTerminalNote,
  type GateBannerData,
  type TerminalNote,
} from '@/components/agent/gate-banner';
import {
  formatRunStreamError,
  PlanList,
  RunErrorAlert,
  RunHeader,
  RunLoginPrompt,
  type StreamStatus,
} from '@/components/agent/plan-list';
import {
  reduceTimelineSteps,
  stepsFromRunDetail,
  ToolCallList,
  type TimelineStep,
} from '@/components/agent/tool-call-list';
import { ApiError, fetchAgentRun } from '@/lib/api';
import { getSession, subscribeSession } from '@/lib/auth';
import { streamAgentEventsWithReconnect } from '@/lib/sse';

interface RunState {
  readonly runDetail: AgentRunDetail | null;
  readonly plan: AgentPlan | null;
  readonly promptVersion: string | null;
  readonly steps: readonly TimelineStep[];
  readonly gateBanner: GateBannerData | null;
  readonly terminalNote: TerminalNote | null;
  readonly streamStatus: StreamStatus;
  readonly errorMessage: string | null;
}

type RunAction =
  | { readonly type: 'reset' }
  | { readonly type: 'ended' }
  | { readonly type: 'hydrated'; readonly detail: AgentRunDetail }
  | { readonly type: 'event'; readonly event: AgentEvent }
  | { readonly type: 'status'; readonly status: StreamStatus }
  | { readonly type: 'error'; readonly message: string };

const INITIAL_STATE: RunState = {
  runDetail: null,
  plan: null,
  promptVersion: null,
  steps: [],
  gateBanner: null,
  terminalNote: null,
  streamStatus: { kind: 'connecting' },
  errorMessage: null,
};
const getServerSnapshot = (): null => null;

function runReducer(state: RunState, action: RunAction): RunState {
  if (action.type === 'reset') return INITIAL_STATE;
  if (action.type === 'status') return { ...state, streamStatus: action.status };
  if (action.type === 'error') {
    return { ...state, streamStatus: { kind: 'error' }, errorMessage: action.message };
  }
  if (action.type === 'ended') {
    const active =
      state.streamStatus.kind === 'streaming' || state.streamStatus.kind === 'connecting';
    return active ? { ...state, streamStatus: { kind: 'closed' } } : state;
  }
  if (action.type === 'hydrated') {
    const steps = stepsFromRunDetail(action.detail);
    return {
      ...state,
      runDetail: action.detail,
      plan: action.detail.plan ?? state.plan,
      promptVersion: action.detail.promptVersion,
      steps: steps.length > 0 ? steps : state.steps,
    };
  }
  const { event } = action;
  const note = toTerminalNote(event);
  const streamStatus: StreamStatus = note
    ? { kind: 'closed' }
    : event.event === 'approval.requested'
      ? { kind: 'waiting_gate' }
      : state.streamStatus;
  return {
    ...state,
    plan: event.event === 'plan.created' ? event.plan : state.plan,
    promptVersion: event.event === 'plan.created' ? event.promptVersion : state.promptVersion,
    steps: reduceTimelineSteps(state.steps, event),
    gateBanner: reduceGateBanner(state.gateBanner, event),
    terminalNote: note ?? state.terminalNote,
    streamStatus,
  };
}

export default function AgentRunPage() {
  const { id: runId } = useParams<{ id: string }>();
  const isDemo = runId === 'demo';
  const session = useSyncExternalStore(subscribeSession, getSession, getServerSnapshot);
  const [state, dispatch] = useReducer(runReducer, INITIAL_STATE);
  const [replayNonce, setReplayNonce] = useState(0);

  useEffect(() => {
    if (!isDemo && !session) return;
    const controller = new AbortController();
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    dispatch({ type: 'reset' });

    const hydrate = async (token: string): Promise<void> => {
      try {
        const detail = await fetchAgentRun(token, runId, controller.signal);
        dispatch({ type: 'hydrated', detail });
      } catch (err) {
        if (!controller.signal.aborted && err instanceof ApiError) {
          dispatch({ type: 'error', message: `${err.code}: ${err.message}` });
        }
      }
    };

    const onFallbackPolling = (): void => {
      if (!isDemo && session) {
        dispatch({ type: 'status', status: { kind: 'polling' } });
        pollTimer = setInterval(() => void hydrate(session.accessToken), 2000);
        return;
      }
      dispatch({
        type: 'error',
        message: 'Koneksi pembaruan terputus. Coba putar ulang simulasi.',
      });
    };

    const connect = async (): Promise<void> => {
      if (!isDemo && session) await hydrate(session.accessToken);
      const path = isDemo
        ? '/api/v1/demo/agent-run-sample/stream'
        : `/api/v1/agent-runs/${encodeURIComponent(runId)}/stream`;
      try {
        await streamAgentEventsWithReconnect({
          path,
          token: isDemo ? null : (session?.accessToken ?? null),
          signal: controller.signal,
          reconnectOnClose: !isDemo,
          onOpen: () => {
            dispatch({ type: 'status', status: { kind: 'streaming' } });
          },
          onReconnecting: (attempt) => {
            dispatch({ type: 'status', status: { kind: 'reconnecting', attempt } });
          },
          onEvent: (event) => {
            dispatch({ type: 'event', event });
          },
          onFallbackPolling,
        });
        if (!controller.signal.aborted) dispatch({ type: 'ended' });
      } catch (err) {
        if (!controller.signal.aborted) {
          dispatch({ type: 'error', message: formatRunStreamError(err, isDemo) });
        }
      }
    };

    void connect();
    return () => {
      controller.abort();
      if (pollTimer) clearInterval(pollTimer);
    };
  }, [isDemo, runId, session, replayNonce]);

  if (!isDemo && !session) return <RunLoginPrompt />;
  return (
    <div className="space-y-8">
      <RunHeader
        runId={runId}
        isDemo={isDemo}
        goal={state.runDetail?.goal ?? null}
        promptVersion={state.promptVersion}
        streamStatus={state.streamStatus}
        onReplay={() => {
          setReplayNonce((n) => n + 1);
        }}
      />
      {state.errorMessage ? <RunErrorAlert message={state.errorMessage} /> : null}
      {state.gateBanner ? <GateBanner gate={state.gateBanner} isDemo={isDemo} /> : null}
      {state.terminalNote ? <TerminalNoteBanner note={state.terminalNote} /> : null}
      <div className="grid gap-8 lg:grid-cols-12">
        <PlanList plan={state.plan} stopped={state.terminalNote !== null} />
        <ToolCallList steps={state.steps} />
      </div>
    </div>
  );
}
