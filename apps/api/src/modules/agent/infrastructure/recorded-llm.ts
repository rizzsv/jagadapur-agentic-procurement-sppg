import { Logger } from '@nestjs/common';
import { ToolNameSchema } from '@dapurjaga/shared';

import {
  LlmError,
  RunStopError,
  type LlmContent,
  type LlmPort,
  type LlmTurnRequest,
  type LlmTurnResult,
  type RunView,
} from '../domain/llm-port.js';
import { readClaimTargets } from '../domain/claim-run.js';
import { isClosingRun } from '../domain/close-run.js';
import { isMatchRun } from '../domain/match-run.js';
import { isPaymentRun } from '../domain/payment-run.js';
import { asModelContent } from '../domain/resume.js';
import { moveAfterGate } from '../domain/rule-based-plan.js';

import { toTurnResult } from './rule-based-planner.js';

/** One stored step of the recorded run, as far as a replay needs it. */
export interface RecordedStep {
  sequence: number;
  type: string;
  toolName: string | null;
  args: unknown;
  isError: boolean;
  errorCode: string | null;
  modelContent: unknown;
}

/** Where recordings come from: the runs already in the database. */
export interface RecordingSource {
  /** The named run, or the latest live one of this kitchen that reached G1. */
  findRecordedRun(query: {
    sppgId: string;
    runId: string | null;
  }): Promise<{ id: string; goal: string } | null>;
  findRecordedSteps(runId: string): Promise<RecordedStep[]>;
}

const MODEL_PREFIX = 'replay:';
/** The steps a model turn produced. The rest is the orchestrator speaking. */
const MODEL_STEP_TYPES: readonly string[] = ['PLAN', 'MODEL_MESSAGE', 'TOOL_CALL'];

/**
 * `AGENT_MODE=replay`: a recorded run's answers over tools that really run
 * (KAN-43 decision 7).
 *
 * Only the model's side comes off the recording. A tool may therefore answer
 * differently than it did then, and once one fails that used to succeed, the
 * recorded calls after it were made for a situation that no longer exists. The
 * run stops there and says at which step.
 *
 * Which run is being replayed is kept in the run's own `model` name, so a
 * recording made meanwhile cannot take over halfway.
 */
export class RecordedLlm implements LlmPort {
  private readonly logger = new Logger(RecordedLlm.name);

  public constructor(
    private readonly source: RecordingSource,
    private readonly sourceRunId: string | undefined,
  ) {}

  public async generate({ run }: LlmTurnRequest): Promise<LlmTurnResult> {
    const afterGate = moveAfterGate(run);
    if (afterGate !== null) {
      return toTurnResult(afterGate, run.model === '' ? 'replay' : run.model);
    }

    if (
      isPaymentRun(run.goal) ||
      isMatchRun(run.goal) ||
      isClosingRun(run.goal) ||
      readClaimTargets(run.goal) !== null
    ) {
      throw new RunStopError(
        null,
        'Mode replay hanya memutar run belanja. Untuk pembayaran, klaim, pencocokan tagihan, dan penutupan periode pakai AGENT_MODE=manual.',
      );
    }
    const recordedRunId = await this.resolveSource(run);
    const turns = toRecording(await this.source.findRecordedSteps(recordedRunId));
    assertStillOnTrack(run, turns, recordedRunId);

    const turn = turns[run.turnIndex];
    if (turn === undefined) {
      throw new RunStopError(
        'REPLAY_DIVERGED',
        `Rekaman ${recordedRunId} habis di langkah #${String(run.lastCall?.sequence ?? run.turnIndex)} sebelum G1 terbuka.`,
      );
    }
    return toResult(turn, recordedRunId);
  }

  private async resolveSource(run: RunView): Promise<string> {
    const pinned = run.model.startsWith(MODEL_PREFIX) ? run.model.slice(MODEL_PREFIX.length) : null;
    const found = await this.source.findRecordedRun({
      sppgId: run.sppgId,
      runId: pinned ?? this.sourceRunId ?? null,
    });
    if (found === null) {
      throw new LlmError(
        'NOT_CONFIGURED',
        this.sourceRunId === undefined
          ? 'Belum ada run live yang mencapai G1 untuk diputar ulang. Isi REPLAY_SOURCE_RUN_ID, atau pakai AGENT_MODE=manual.'
          : `REPLAY_SOURCE_RUN_ID=${this.sourceRunId} bukan run dapur ini yang mencapai G1.`,
      );
    }
    if (pinned === null && found.goal !== run.goal) {
      this.logger.warn(
        `Run ${run.runId} memutar rekaman ${found.id} yang tujuannya berbeda; bahan mengikuti rekaman, dan run berhenti kalau tanggal rekaman di luar tanggal tujuan ini.`,
      );
    }
    return found.id;
  }
}

interface RecordedTurn extends RecordedStep {
  content: LlmContent;
}

/** The model turns in order, up to the call that opened G1. */
function toRecording(steps: readonly RecordedStep[]): RecordedTurn[] {
  const turns: RecordedTurn[] = [];
  for (const step of steps) {
    if (!MODEL_STEP_TYPES.includes(step.type)) {
      continue;
    }
    const content = asModelContent(step.modelContent);
    if (content === null) {
      throw new LlmError(
        'NOT_CONFIGURED',
        `Rekaman tidak lengkap: langkah #${String(step.sequence)} tidak menyimpan jawaban model.`,
      );
    }
    turns.push({ ...step, content });
    if (
      step.toolName === 'request_approval' &&
      !step.isError &&
      !(
        step.args &&
        typeof step.args === 'object' &&
        'gate' in step.args &&
        step.args.gate === 'G2'
      )
    ) {
      break;
    }
  }
  return turns;
}

/**
 * Stops when the last call failed in a way the recording does not know.
 *
 * The other direction is fine: a call that failed then and works now leaves
 * more possible, not less, and the recorded turns after it still make sense.
 */
function assertStillOnTrack(
  run: RunView,
  turns: readonly RecordedTurn[],
  recordedRunId: string,
): void {
  const { lastCall } = run;
  const recorded = turns[run.turnIndex - 1];
  if (lastCall === null || lastCall.errorCode === null || recorded?.type !== 'TOOL_CALL') {
    return;
  }
  if (recorded.isError && recorded.errorCode === lastCall.errorCode) {
    return;
  }
  const before = recorded.isError ? (recorded.errorCode ?? 'gagal') : 'berhasil';
  throw new RunStopError(
    'REPLAY_DIVERGED',
    `Replay menyimpang dari rekaman ${recordedRunId} di langkah #${String(lastCall.sequence)} (${lastCall.toolName}): sekarang ${lastCall.errorCode}, di rekaman ${before}. ${lastCall.errorMessage ?? ''}`.trim(),
  );
}

function toResult(turn: RecordedTurn, recordedRunId: string): LlmTurnResult {
  const toolName = ToolNameSchema.nullable().parse(turn.toolName);
  return {
    content: turn.content,
    text: readText(turn.content),
    functionCalls:
      toolName === null ? [] : [{ name: toolName, args: turn.args ?? {}, planStepId: null }],
    model: `${MODEL_PREFIX}${recordedRunId}`,
    // The tokens were paid for by the recorded run, not by this one.
    usage: null,
  };
}

function readText(content: LlmContent): string | null {
  const text = content.parts
    .map((part) =>
      typeof part === 'object' && part !== null && 'text' in part && typeof part.text === 'string'
        ? part.text
        : '',
    )
    .join('')
    .trim();
  return text === '' ? null : text;
}
