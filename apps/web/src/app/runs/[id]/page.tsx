'use client';

import { isTerminalAgentEvent } from '@dapurjaga/shared';
import { useParams } from 'next/navigation';
import { useEffect, useMemo, useReducer, useState, useSyncExternalStore } from 'react';

import { AgenticPhaseBar } from '@/components/agent/agentic-phase-bar';
import {
  deriveAgenticPhases,
  extractWorkspaceArtifacts,
} from '@/components/agent/extract-artifacts';
import { GateBanner, TerminalNoteBanner } from '@/components/agent/gate-banner';
import {
  formatRunStreamError,
  PlanList,
  RunErrorAlert,
  RunHeader,
  RunLoginPrompt,
} from '@/components/agent/plan-list';
import { INITIAL_RUN_STATE, runReducer } from '@/components/agent/run-state';
import { ToolCallList } from '@/components/agent/tool-call-list';
import { WorkspaceArtifacts } from '@/components/agent/workspace-artifacts';
import { ApiError, fetchAgentRun, fetchAgentRunSteps } from '@/lib/api';
import { getSession, subscribeSession } from '@/lib/auth';
import { streamAgentEventsWithReconnect } from '@/lib/sse';

const getServerSnapshot = (): null => null;
const STEPS_REFRESH_DEBOUNCE_MS = 250;

export default function AgentRunPage() {
  const { id: runId } = useParams<{ id: string }>();
  const isDemo = runId === 'demo';
  const session = useSyncExternalStore(subscribeSession, getSession, getServerSnapshot);
  const [state, dispatch] = useReducer(runReducer, INITIAL_RUN_STATE);
  const [replayNonce, setReplayNonce] = useState(0);

  useEffect(() => {
    if (!isDemo && !session) return;
    const controller = new AbortController();
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let stepsTimer: ReturnType<typeof setTimeout> | null = null;
    dispatch({ type: 'reset' });

    const refreshSteps = async (token: string): Promise<void> => {
      try {
        const list = await fetchAgentRunSteps(token, runId, controller.signal);
        if (!controller.signal.aborted) {
          dispatch({ type: 'steps_loaded', stepDetails: list.steps });
        }
      } catch {
        // Keep live SSE timeline intact if /steps refresh transiently fails.
      }
    };

    const scheduleStepsRefresh = (token: string): void => {
      if (stepsTimer) clearTimeout(stepsTimer);
      stepsTimer = setTimeout(() => {
        stepsTimer = null;
        if (!controller.signal.aborted) void refreshSteps(token);
      }, STEPS_REFRESH_DEBOUNCE_MS);
    };

    const hydrate = async (token: string): Promise<void> => {
      try {
        const detail = await fetchAgentRun(token, runId, controller.signal);
        dispatch({ type: 'hydrated', detail });
        await refreshSteps(token);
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
      const token = isDemo ? null : (session?.accessToken ?? null);
      if (token) await hydrate(token);
      const path = isDemo
        ? '/api/v1/demo/agent-run-sample/stream'
        : `/api/v1/agent-runs/${encodeURIComponent(runId)}/stream`;
      try {
        await streamAgentEventsWithReconnect({
          path,
          token,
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
            const shouldRefreshSteps =
              token !== null &&
              (event.event === 'step.completed' ||
                event.event === 'approval.requested' ||
                event.event === 'approval.decided' ||
                isTerminalAgentEvent(event));
            if (shouldRefreshSteps) scheduleStepsRefresh(token);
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
      if (stepsTimer) clearTimeout(stepsTimer);
    };
  }, [isDemo, runId, session, replayNonce]);

  const phases = useMemo(
    () =>
      deriveAgenticPhases({
        timelineSteps: state.steps,
        gateBanner: state.gateBanner,
        terminalNote: state.terminalNote,
      }),
    [state.steps, state.gateBanner, state.terminalNote],
  );

  const artifacts = useMemo(
    () =>
      extractWorkspaceArtifacts({
        stepDetails: state.stepDetails,
        timelineSteps: state.steps,
        gateBanner: state.gateBanner,
      }),
    [state.stepDetails, state.steps, state.gateBanner],
  );

  if (!isDemo && !session) return <RunLoginPrompt />;
  return (
    <div className="space-y-6">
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
      <AgenticPhaseBar phases={phases} />
      {state.errorMessage ? <RunErrorAlert message={state.errorMessage} /> : null}
      {state.terminalNote ? <TerminalNoteBanner note={state.terminalNote} /> : null}
      <div className="grid items-start gap-6 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-5">
          <PlanList plan={state.plan} stopped={state.terminalNote !== null} />
          <ToolCallList steps={state.steps} />
        </div>
        <div className="space-y-6 lg:col-span-7">
          <WorkspaceArtifacts artifacts={artifacts} isDemo={isDemo} />
          {state.gateBanner ? <GateBanner gate={state.gateBanner} isDemo={isDemo} /> : null}
        </div>
      </div>
    </div>
  );
}
