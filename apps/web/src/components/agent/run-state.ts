import type { AgentEvent, AgentPlan, AgentRunDetail, AgentStepDetail } from '@dapurjaga/shared';

import {
  reduceGateBanner,
  toTerminalNote,
  type GateBannerData,
  type TerminalNote,
} from '@/components/agent/gate-banner';
import type { StreamStatus } from '@/components/agent/plan-list';
import {
  reduceTimelineSteps,
  stepsFromRunDetail,
  type TimelineStep,
} from '@/components/agent/tool-call-list';

export interface RunState {
  readonly runDetail: AgentRunDetail | null;
  readonly plan: AgentPlan | null;
  readonly promptVersion: string | null;
  readonly steps: readonly TimelineStep[];
  readonly stepDetails: readonly AgentStepDetail[];
  readonly gateBanner: GateBannerData | null;
  readonly terminalNote: TerminalNote | null;
  readonly streamStatus: StreamStatus;
  readonly errorMessage: string | null;
}

export type RunAction =
  | { readonly type: 'reset' }
  | { readonly type: 'ended' }
  | { readonly type: 'hydrated'; readonly detail: AgentRunDetail }
  | { readonly type: 'steps_loaded'; readonly stepDetails: readonly AgentStepDetail[] }
  | { readonly type: 'event'; readonly event: AgentEvent }
  | { readonly type: 'status'; readonly status: StreamStatus }
  | { readonly type: 'error'; readonly message: string };

export const INITIAL_RUN_STATE: RunState = {
  runDetail: null,
  plan: null,
  promptVersion: null,
  steps: [],
  stepDetails: [],
  gateBanner: null,
  terminalNote: null,
  streamStatus: { kind: 'connecting' },
  errorMessage: null,
};

export function runReducer(state: RunState, action: RunAction): RunState {
  if (action.type === 'reset') return INITIAL_RUN_STATE;
  if (action.type === 'status') return { ...state, streamStatus: action.status };
  if (action.type === 'steps_loaded') return { ...state, stepDetails: action.stepDetails };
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
