import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import type { z } from 'zod';
import {
  cleanUntrusted,
  DraftPeriodReportResultSchema,
  parseAgentPlan,
  RequestApprovalResultSchema,
  UNTRUSTED_TEXT_LIMITS,
  type AgentEvent,
  type AgentPlan,
  type ApprovalPayload,
  type RunStopCode,
  type ToolName,
} from '@dapurjaga/shared';

import type { AuditRecordInput } from '../../audit/domain/event.js';
import { describeOpenItems } from '../../report/domain/period-report.js';
import { ToolRegistryService } from '../../tools/tool-registry.service.js';
import { isClosingRun } from '../domain/close-run.js';
import { findOpenWork } from '../domain/closing.js';
import {
  findLimitBreach,
  MAX_ARGUMENT_RETRIES_PER_STEP,
  MAX_CLOSING_REMINDERS,
  MAX_PLAN_RETRIES,
  MAX_RECOVERIES,
  MAX_REPLANS_AFTER_REJECTION,
} from '../domain/limits.js';
import {
  LlmError,
  RunStopError,
  type LlmContent,
  type LlmFunctionCall,
  type LlmTurnResult,
} from '../domain/llm-port.js';
import {
  approvalDecisionObservation,
  closingReminder,
  complianceRequiredObservation,
  dateOutOfScopeObservation,
  declinedObservation,
  errorObservation,
  notAllowedObservation,
  planAcceptedTurn,
  planRequestTurn,
  retryExhaustedObservation,
  successObservation,
  toFunctionResponseContent,
  toUserTextContent,
  type ToolObservation,
} from '../domain/observation.js';
import { findSuspiciousTexts, flagAs, type FlaggedText } from '../domain/outside-text.js';
import { rebuildConversation, type StoredStep } from '../domain/resume.js';
import { RUN_HEARTBEAT_MS, RunTakenOverError } from '../domain/run-admission.js';
import {
  findGateMisuse,
  findGoalRefusal,
  findMatchMisuse,
  isToolOfRun,
} from '../domain/run-kind.js';
import { scopeArgsToRun, type ScopedArgs } from '../domain/run-dates.js';
import { composeRunSummary, readUsedApproval, type RunFacts } from '../domain/run-summary.js';
import { transition } from '../domain/run-state.js';
import {
  describeCompliance,
  nextStep,
  repairGuidance,
  repairsExhausted,
  rulesFailed,
  rulesPassed,
} from '../domain/sourcing-progress.js';
import { functionCallNames, isEmptyTurn, unrunCallNames } from '../domain/turn-sequence.js';
import {
  AgentRunRepository,
  type RecordStepInput,
} from '../infrastructure/agent-run.repository.js';
import { AgentRuntime } from '../infrastructure/agent-runtime.js';
import { INTERRUPTED_AFTER_MS } from '../infrastructure/process-pulse.js';
import {
  buildPlanRetryPrompt,
  CLAIM_SUMMARY_PROMPT,
  CLOSE_SUMMARY_PROMPT,
  FINAL_SUMMARY_PROMPT,
  MATCH_SUMMARY_PROMPT,
  PAYMENT_SUMMARY_PROMPT,
  PROMPT_VERSION,
} from '../prompts/system.js';

import { isKind, REMINDER_KIND, RunSession, type RunInput } from './run-session.js';

/**
 * The agent loop (T-32, AI_AGENT.md §2).
 *
 * Plan first, then act and observe, and the order is the point: the plan is
 * saved and streamed **before any tool runs**, because a plan a human only sees
 * afterwards is a report, not a decomposition. Everything else here exists to
 * keep three promises:
 *
 *  - **The model never decides what it is allowed to do.** Only the current
 *    phase's tools are declared at all, and a call to anything else comes back
 *    as `TOOL_NOT_ALLOWED` without reaching a handler (AI_AGENT.md §3).
 *  - **The model never sees its own context.** `sppgId`, `periodId`, `asOf` and
 *    the rule config version are the run's, fixed when it starts; the model
 *    sends arguments, never a kitchen or a period (§4).
 *  - **The conversation is replayed verbatim.** Each model turn is appended to
 *    the history exactly as it arrived, because its thought signature lives
 *    inside those parts and a rebuilt one is rejected (§6).
 *
 * Sourcing ends `WAITING_APPROVAL`, when `request_approval` opens G1, or
 * `STOPPED`, when the loop has a reason to give up: the rules still fail after
 * two repairs, the gate was refused three times, or the model keeps closing the
 * run with a text instead of asking (KAN-28). A paused run is not finished: no
 * closing event is written, the stream stays open, and `resume()` picks the
 * same conversation up once a human has decided. An approval moves it to
 * `EXECUTE`, where a text ends the run `COMPLETED` only once
 * `send_purchase_orders` has queued what was approved (T-39).
 */

export type { RunInput } from './run-session.js';

/** What `resume` needs: the paused run, and the decision it was waiting on. */
export interface ResumeInput extends RunInput {
  approval: {
    gate: string;
    approvalId: string;
    approved: boolean;
    reason: string | null;
    /** Times this gate has been refused in this run, this one included. */
    rejectionCount: number;
  };
}

/** A run whose process stopped under it, with the last gate a human decided, if any. */
export interface RecoverInput extends RunInput {
  status: 'PLANNING' | 'RUNNING';
  approval:
    | (ResumeInput['approval'] & {
        /** What was signed, when the run had already acted on it. */
        usedPayload?: ApprovalPayload | null;
      })
    | null;
}

/** Where the run got to, for the caller that started it. */
export interface RunOutcome {
  /** `INTERRUPTED`: this process let go of it, and the next open stream carries it on. */
  status: 'COMPLETED' | 'FAILED' | 'STOPPED' | 'WAITING_APPROVAL' | 'INTERRUPTED';
  summary: string;
  toolCallCount: number;
}

/** How long a closing run waits for its payments or claim: three seconds. */
const OUTCOME_POLLS = 30;
const OUTCOME_POLL_MS = 100;

/** How a stored decision is recognised, and what a run cut off mid-turn is told. */
const DECISION_KIND = 'KEPUTUSAN_APPROVAL';
const RECOVERY_KIND = 'DILANJUTKAN';
const CONTINUE_PROMPT = 'Lanjutkan dari langkah terakhir.';

/** What the panel says when the fault is ours: the row and the log keep the cause. */
const SERVER_FAULT = 'Run gagal karena gangguan di server. Mulai run baru untuk mencoba lagi.';

/** How long a shutdown waits for the runs in hand to be let go of. */
const SHUTDOWN_WAIT_MS = 5_000;

type Emit = (event: AgentEvent) => void;

/** Why a run stops, and the code for it when the work itself is the reason. */
interface StopCause {
  reason: string;
  code: RunStopCode | null;
  /** The reason without a person's own words, which stay out of the hashed trail. */
  auditedReason?: string;
}

/** What a step's model turn cost, on a step no model produced. */
const NO_TURN_COST = {
  promptTokens: null,
  responseTokens: null,
  thoughtTokens: null,
  modelDurationMs: null,
  quotaWaitMs: null,
} as const;

/**
 * What the turn behind a step cost, in tokens and in time.
 *
 * On every step a model produced, tool calls included: those are the rows that
 * spend a run's tokens and its thinking time (KAN-21 decision 4).
 */
function turnCost(turn: LlmTurnResult, session: RunSession) {
  return {
    promptTokens: turn.usage?.promptTokens ?? null,
    responseTokens: turn.usage?.responseTokens ?? null,
    thoughtTokens: turn.usage?.thoughtTokens ?? null,
    modelDurationMs: session.lastTurnMs,
    quotaWaitMs: turn.quotaWaitMs ?? 0,
  };
}

/** Whether the model already heard about this decision before the run was cut off. */
function wasTold(steps: readonly StoredStep[], approvalId: string): boolean {
  return steps.some(
    ({ type, modelContent }) =>
      type === 'OBSERVATION' && JSON.stringify(modelContent).includes(approvalId),
  );
}

@Injectable()
export class Orchestrator implements OnModuleDestroy {
  private readonly logger = new Logger(Orchestrator.name);
  /** Runs this process is working on right now. */
  private readonly driving = new Map<string, Promise<RunOutcome>>();

  public constructor(
    private readonly runs: AgentRunRepository,
    private readonly registry: ToolRegistryService,
    private readonly runtime: AgentRuntime,
  ) {}

  /**
   * Runs one agent run to its end.
   *
   * Never throws for anything the run itself can go wrong about: a failure is a
   * `FAILED` row, a finished state and a `run.failed` event, because the caller
   * is a fire-and-forget background task and an unhandled rejection there would
   * leave a run `RUNNING` for ever with nobody to tell.
   */
  public async run(input: RunInput, emit: Emit): Promise<RunOutcome> {
    return this.drive(input, emit, (session) => this.begin(session, emit));
  }

  /** Whether this process is working on the run, as against only its row saying so. */
  public isDriving(runId: string): boolean {
    return this.driving.has(runId);
  }

  /**
   * Lets every run go at its next step, while the database is still connected.
   *
   * Bounded, because Cloud Run kills the process ten seconds after `SIGTERM`. A
   * run that does not make it, one waiting on the model, is taken over later.
   */
  public async onModuleDestroy(): Promise<void> {
    this.runtime.pulse.stop();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, SHUTDOWN_WAIT_MS);
    });
    await Promise.race([Promise.allSettled(this.driving.values()), deadline]);
    clearTimeout(timer);
  }

  private async drive(
    input: RunInput,
    emit: Emit,
    work: (session: RunSession) => Promise<RunOutcome>,
  ): Promise<RunOutcome> {
    const session = new RunSession(input, this.runtime.clock());
    session.lostMsAtStart = this.runtime.pulse.lostMs();
    const outcome = work(session)
      .catch((error: unknown) => this.fail(session, error, emit))
      .catch((error: unknown) => this.yieldRun(session, error));
    this.driving.set(input.runId, outcome);
    const heartbeat = setInterval(() => {
      if (this.isInterrupted(session)) {
        return; // About to let go: nothing to keep.
      }
      this.runs.renewRun(input.runId).catch((error: unknown) => {
        this.logger.warn(`Run ${input.runId} gagal memperbarui tandanya: ${String(error)}`);
      });
    }, RUN_HEARTBEAT_MS);
    heartbeat.unref();
    try {
      return await outcome;
    } finally {
      clearInterval(heartbeat);
      this.driving.delete(input.runId);
    }
  }

  private async begin(session: RunSession, emit: Emit): Promise<RunOutcome> {
    const refusal = findGoalRefusal(session.goal);
    if (refusal !== null) {
      return await this.stop(session, { reason: refusal, code: null }, emit);
    }
    const plan = await this.plan(session, emit);
    await this.runs.setStatus(session.runId, transition('PLANNING', 'RUNNING'), session.phase);
    session.startActing(plan);
    // The turn that made the first live run possible at all.
    //
    // `plan()` leaves the history ending with the model's own plan text, and
    // the next request would have been sent exactly like that: no new user
    // turn, nothing to answer. Gemini replies `400`, the run fails with
    // `INVALID_REQUEST` after two minutes of planning, and no test noticed
    // for weeks because `ScriptedLlm` answered anyway (KAN-21, AI_AGENT.md
    // §6). The replay in `rebuildConversation` puts the same turn back.
    session.push(planAcceptedTurn());
    return this.act(session, emit);
  }

  // ----------------------------------------------------------- planning

  /**
   * Asks for the plan, up to three times in all (AI_AGENT.md §2).
   *
   * The retry sends back what was wrong with the previous answer and nothing
   * else. Repeating the whole instruction would spend a turn telling the model
   * things it already followed.
   */
  private async plan(session: RunSession, emit: Emit): Promise<AgentPlan> {
    const tools = this.registry.getDeclarations('PLAN');
    session.push(planRequestTurn());

    for (let attempt = 0; attempt <= MAX_PLAN_RETRIES; attempt += 1) {
      const turn = await this.turn(session, tools);
      const parsed = parseAgentPlan(turn.text ?? '');

      await this.record(session, {
        agentRunId: session.runId,
        sequence: session.nextSequence(),
        type: 'PLAN',
        toolName: null,
        args: null,
        result: parsed.ok ? parsed.plan : { gagal: parsed.reason, pesan: parsed.message },
        modelContent: turn.content,
        isError: !parsed.ok,
        errorCode: parsed.ok ? null : parsed.reason,
        errorMessage: parsed.ok ? null : parsed.message,
        startedAt: session.lastTurnStartedAt,
        durationMs: session.lastTurnMs,
        model: turn.model,
        ...turnCost(turn, session),
        // The planning turn's own event is `AGENT_PLAN_CREATED`, written with
        // the plan below. A rejected attempt writes no event: nothing changed.
        audit: null,
      });

      if (parsed.ok) {
        await this.runs.savePlan({
          sppgId: session.ctx.sppgId,
          runId: session.runId,
          plan: parsed.plan,
          promptVersion: PROMPT_VERSION,
          occurredAt: this.runtime.clock(),
        });
        emit({
          event: 'plan.created',
          runId: session.runId,
          at: this.now(),
          plan: parsed.plan,
          promptVersion: PROMPT_VERSION,
        });
        return parsed.plan;
      }

      this.logger.warn(`Rencana run ${session.runId} tidak sah (${parsed.reason}); meminta ulang.`);
      session.push(toUserTextContent(buildPlanRetryPrompt(parsed.message)));
    }

    throw new LlmError(
      'INVALID_REQUEST',
      `Model tidak menghasilkan rencana yang sah setelah ${String(MAX_PLAN_RETRIES + 1)} percobaan.`,
    );
  }

  // ------------------------------------------------------- act / observe

  private async act(session: RunSession, emit: Emit): Promise<RunOutcome> {
    const tools = this.registry
      .getDeclarations(session.phase)
      .filter((tool) => isToolOfRun(session.goal, tool.name));
    const allowed = new Set(tools.map((tool) => tool.name));

    for (;;) {
      if (this.isInterrupted(session)) {
        return this.letGo(session);
      }
      const breach = findLimitBreach(session.progress(this.runtime.clock()), this.runtime.limits);
      if (breach !== null) {
        return session.isDelivered
          ? this.finish(session, null, emit)
          : this.stop(session, { reason: breach.reason, code: null }, emit);
      }

      const turn = await this.turn(session, tools);
      const call = turn.functionCalls[0] ?? null;

      if (call === null) {
        const ended = await this.closeOrRemind(session, turn, emit);
        if (ended !== null) {
          return ended;
        }
        continue;
      }

      const ended = await this.handleCall({
        session,
        call,
        allowed,
        emit,
        turn,
      });
      if (ended !== null) {
        return ended;
      }
    }
  }

  // ------------------------------------------------------------- resume

  /**
   * Carries a paused run on, once its gate has been decided (T-38 decision 6).
   *
   * The conversation is replayed from `AgentStep` rather than kept in memory,
   * because that is the point of putting run state in Postgres: an approval can
   * take hours and the process will not be the same one (ARCHITECTURE.md §1.4).
   * The decision is stored as a step like every other turn, so that the replay
   * after a second rejection still contains the first.
   *
   * After a rejection the model may re-plan and ask again, twice in a run. The
   * third refusal ends the run without another model turn (KAN-28 decision 5).
   */
  public async resume(input: ResumeInput, emit: Emit): Promise<RunOutcome> {
    return this.drive(input, emit, async (session) => {
      this.replay(session, await this.runs.findStepsForResume(input.runId));
      session.decideGate(input.approval);

      await this.runs.setStatus(session.runId, transition('RESUMABLE', 'RUNNING'), session.phase);
      await this.tellDecision(session, input.approval, emit);
      return this.actOnDecision(session, input.approval, emit);
    });
  }

  /**
   * Carries on a run whose process was killed or frozen in the middle of it.
   *
   * Everything that was finished is in `AgentStep`, so this is a resume without a
   * new decision. A tool call the process did not live to record is simply asked
   * for again: a tool that writes does so in one transaction, and one that uses up
   * an approval cannot use it twice. A plan that was not accepted yet is made anew.
   *
   * With the approval already used, what it allowed is in the outbox and the run
   * is closed without a model turn. Asked again, the tool would refuse, and a
   * purchase that went out would end as `STOPPED`.
   */
  public async recover(input: RecoverInput, emit: Emit): Promise<RunOutcome> {
    return this.drive(input, emit, async (session) => {
      const stored = await this.runs.findStepsForResume(input.runId);
      const planning = input.status === 'PLANNING';
      if (planning) {
        session.continueSequence(stored.length);
      } else {
        this.replay(session, stored);
      }
      const { approval } = input;
      const delivered = readUsedApproval(approval?.usedPayload);
      if (approval !== null && delivered !== null) {
        session.decideGate(approval);
        session.facts = { ...session.facts, ...delivered };
        await this.note(session, RECOVERY_KIND, { content: null });
        return this.finish(session, null, emit);
      }
      if (stored.filter((step) => isKind(step, RECOVERY_KIND)).length >= MAX_RECOVERIES) {
        const reason = `Run terputus lebih dari ${String(MAX_RECOVERIES)} kali dan tidak dilanjutkan lagi. Mulai run baru.`;
        return this.stop(session, { reason, code: null }, emit);
      }
      // For the count only: the model is not told, so its conversation is unchanged.
      await this.note(session, RECOVERY_KIND, { content: null });
      if (planning) {
        return this.begin(session, emit);
      }

      if (approval !== null) {
        session.decideGate(approval);
        if (!wasTold(stored, approval.approvalId)) {
          await this.tellDecision(session, approval, emit);
        }
      }
      if (session.history.at(-1)?.role === 'model') {
        // Gemini refuses a conversation with nothing in it to answer.
        await this.tell(session, 'LANJUTKAN', toUserTextContent(CONTINUE_PROMPT));
      }
      return approval === null
        ? this.act(session, emit)
        : this.actOnDecision(session, approval, emit);
    });
  }

  private replay(session: RunSession, stored: readonly StoredStep[]): void {
    session.restore(rebuildConversation(stored), stored, this.runtime);
  }

  /** Works on after a decision, unless the decision itself ends the run. */
  private async actOnDecision(
    session: RunSession,
    { approved, gate, reason, rejectionCount }: ResumeInput['approval'],
    emit: Emit,
  ): Promise<RunOutcome> {
    if (!approved && gate === 'G3') {
      const auditedReason = 'G3 ditolak. Tidak ada klaim yang diajukan ke pemasok.';
      return await this.stop(
        session,
        {
          code: 'APPROVAL_REJECTED',
          reason: `${auditedReason} Alasan: ${cleanUntrusted(reason ?? 'tidak disebutkan', UNTRUSTED_TEXT_LIMITS.alasan_penolak)}`,
          auditedReason,
        },
        emit,
      );
    }
    if (!approved && gate === 'G4') {
      // Shopping can be planned again; the same bill cannot be asked twice.
      return await this.stop(
        session,
        {
          code: 'APPROVAL_REJECTED',
          reason: 'G4 ditolak. Tidak ada pembayaran yang dijadwalkan.',
        },
        emit,
      );
    }
    if (!approved && gate === 'G5') {
      const auditedReason = 'G5 ditolak. Periode tetap terbuka.';
      return await this.stop(
        session,
        {
          code: 'APPROVAL_REJECTED',
          reason: `${auditedReason} Alasan: ${cleanUntrusted(reason ?? 'tidak disebutkan', UNTRUSTED_TEXT_LIMITS.alasan_penolak)}`,
          auditedReason,
        },
        emit,
      );
    }
    if (!approved && rejectionCount > MAX_REPLANS_AFTER_REJECTION) {
      return await this.stop(
        session,
        {
          code: 'APPROVAL_REJECTED',
          reason: `${gate} ditolak ${String(rejectionCount)} kali; batas ${String(MAX_REPLANS_AFTER_REJECTION)} pengajuan ulang per run sudah habis.`,
        },
        emit,
      );
    }
    return this.act(session, emit);
  }

  private isInterrupted(session: RunSession): boolean {
    return this.runtime.pulse.lostMs() - session.lostMsAtStart >= INTERRUPTED_AFTER_MS;
  }

  /**
   * Drops the run without an ending, for `recover` to pick up.
   *
   * What a frozen process reports next (a timeout, a lost connection, five
   * minutes gone) says something about the process and nothing about the run.
   */
  private async letGo(session: RunSession): Promise<RunOutcome> {
    this.logger.warn(`Run ${session.runId} terputus; dilanjutkan saat stream-nya dibuka lagi.`);
    await this.runs.releaseRun(session.runId, session.knownSteps).catch((error: unknown) => {
      // The row then looks abandoned by itself in under a minute.
      this.logger.error(`Run ${session.runId} tidak bisa dilepas: ${String(error)}`);
    });
    return interrupted(session);
  }

  /** Leaves a run to the process that carried it on; any other error goes up. */
  private yieldRun(session: RunSession, error: unknown): RunOutcome {
    if (!(error instanceof RunTakenOverError)) {
      throw error;
    }
    this.logger.warn(`${error.message} Proses ini berhenti mengerjakannya.`);
    return interrupted(session);
  }

  private async record(session: RunSession, step: RecordStepInput): Promise<void> {
    await this.runs.recordStep(step);
    session.knownSteps = step.sequence + 1;
  }

  /**
   * Runs one tool call, or refuses it, and tells the model which.
   *
   * A refusal is an observation rather than an exception for the same reason
   * the registry returns `INVALID_ARGUMENTS` as a value: the model is expected
   * to read it and correct itself, and a run that died because the model named
   * a tool from the wrong phase would be a fragile agent (AI_AGENT.md §7).
   */
  private async handleCall(request: {
    session: RunSession;
    call: LlmFunctionCall;
    allowed: ReadonlySet<ToolName>;
    emit: Emit;
    /**
     * The model turn that made this call: its content, kept so a resume can
     * replay it, and what it cost.
     */
    turn: LlmTurnResult;
  }): Promise<RunOutcome | null> {
    const { session, emit, turn } = request;
    // Dated by the run before anything else sees the call, so what runs, what
    // is recorded and what a replay reads back are the same arguments (KAN-24).
    const scoped = scopeArgsToRun(request.call.name, request.call.args, session.serviceDates);
    const call = scoped.ok ? { ...request.call, args: scoped.args } : request.call;
    const sequence = session.nextSequence();

    emit({
      event: 'step.started',
      runId: session.runId,
      at: this.now(),
      sequence,
      toolName: call.name,
      planStepId: call.planStepId,
    });

    const startedAt = this.runtime.clock().getTime();
    const observation = await this.observe({
      session,
      call,
      scoped,
      allowed: request.allowed,
    });
    const durationMs = Math.max(0, this.runtime.clock().getTime() - startedAt);
    session.lastCall = {
      sequence,
      toolName: call.name,
      errorCode: observation.ok ? null : readCode(observation),
      errorMessage: observation.ok ? null : readMessage(observation),
    };

    const flagged = session.takeUnflagged(
      observation.ok ? findSuspiciousTexts(call.name, observation.payload.hasil) : [],
    );
    await this.record(session, {
      agentRunId: session.runId,
      sequence,
      type: 'TOOL_CALL',
      toolName: call.name,
      args: call.args,
      result: observation.payload,
      // The turn that produced this call, verbatim. It used to be null, which
      // was fine while nothing resumed: a paused run replays the conversation
      // off these rows, and a function call rebuilt from its arguments loses
      // the thought signature Gemini then refuses (AI_AGENT.md §6, T-38).
      modelContent: turn.content,
      isError: !observation.ok,
      errorCode: observation.ok ? null : readCode(observation),
      errorMessage: observation.ok ? null : readMessage(observation),
      startedAt: new Date(startedAt),
      durationMs,
      model: session.model,
      ...turnCost(turn, session),
      audit: this.toolAudit({ session, call, observation, durationMs }),
      // In the step's own transaction: what was read and that it was suspicious
      // are one fact (T-55).
      alsoAudit: flagged.map((text) => this.flagAudit(session, text)),
    });

    emit({
      event: 'step.completed',
      runId: session.runId,
      at: this.now(),
      sequence,
      toolName: call.name,
      ok: observation.ok,
      summary: summarise(call.name, observation),
      errorCode: observation.ok ? null : readCode(observation),
      durationMs,
    });
    this.emitFlags(session, { sequence, flagged }, emit);

    session.push(toFunctionResponseContent(call.name, observation));

    // Gemini can answer with more than one call in a turn. Only the first is
    // run, but every one of them is answered: a `functionCall` left without a
    // `functionResponse` makes the *next* request illegal, and the run would
    // then die on a 400 that names none of this (KAN-21).
    for (const name of unrunCallNames(turn.content, call.name)) {
      session.push(toFunctionResponseContent(name, declinedObservation(name)));
    }

    if (!observation.ok && readCode(observation) === 'BANK_ACCOUNT_CHANGED') {
      // Nothing the model could try next would make the account right again.
      return this.stop(
        session,
        { code: 'BANK_ACCOUNT_CHANGED', reason: readMessage(observation) },
        emit,
      );
    }

    const unclosable = findClosingObstacle(session.goal, call.name, observation);
    if (unclosable !== null) {
      return this.stop(session, unclosable, emit);
    }

    const { maxRepairRounds } = this.runtime;
    const canRequestException =
      maxRepairRounds === 0 && session.sourcing.compliance?.verdict === 'NEEDS_EXCEPTION';
    if (!canRequestException && repairsExhausted(session.sourcing, maxRepairRounds)) {
      const tried =
        maxRepairRounds === 0
          ? 'Aturan gagal, dan mode ini tidak mencoba memperbaikinya.'
          : `Aturan masih gagal setelah ${String(maxRepairRounds)} putaran perbaikan.`;
      return this.stop(
        session,
        { code: 'RULE_FAILED', reason: `${tried} ${describeCompliance(session.sourcing)}` },
        emit,
      );
    }
    return this.pauseIfGateOpened(session, emit, { call, observation });
  }

  /**
   * Stops the loop when `request_approval` succeeded (decision 5).
   *
   * The run's status is already `WAITING_APPROVAL`: the approval row, the run's
   * pause and the `APPROVAL_REQUESTED` event were written in one transaction by
   * the service, so there is no window in which a gate exists and the agent is
   * still talking. What is left here is the panel's event and ending the loop.
   *
   * `approval.requested` is emitted *after* `step.completed`, so the panel
   * reads the sequence as it happened: the tool ran, it succeeded, and this is
   * what it produced.
   */
  private pauseIfGateOpened(
    session: RunSession,
    emit: Emit,
    turn: { call: LlmFunctionCall; observation: ToolObservation },
  ): RunOutcome | null {
    const { call, observation } = turn;
    if (call.name !== 'request_approval' || !observation.ok) {
      return null;
    }
    const gate = readApprovalResult(observation.payload);
    if (gate === null) {
      return null;
    }

    emit({
      event: 'approval.requested',
      runId: session.runId,
      at: this.now(),
      approvalId: gate.approvalId,
      gate: gate.gate,
      summary: gate.summary,
      payloadHash: gate.payloadHash,
      expiresAt: gate.expiresAt,
      requiredRoles: gate.requiredRoles,
    });

    return {
      status: 'WAITING_APPROVAL',
      summary: `Menunggu persetujuan ${gate.gate}: ${gate.summary}`,
      toolCallCount: session.toolCallCount,
    };
  }

  /**
   * The audit event a tool call amounts to (T-34 decision 7).
   *
   * Name, outcome and duration — never the arguments and never the result. The
   * arguments can carry commodity codes a model chose and the result can carry
   * a supplier's own words; both are already on the `AgentStep` row this event
   * points at, and neither belongs inside a hash the audit page renders
   * (AI_AGENT.md §7).
   *
   * The event is written with the step, in the step's transaction, so a tool
   * call cannot be recorded as a step without being recorded in the trail.
   */
  private toolAudit(request: {
    session: RunSession;
    call: LlmFunctionCall;
    observation: ToolObservation;
    durationMs: number;
  }): Omit<AuditRecordInput, 'stepId'> {
    const { session, call, observation } = request;
    return {
      sppgId: session.ctx.sppgId,
      occurredAt: this.runtime.clock(),
      actorType: 'AGENT',
      actorId: null,
      actorRole: null,
      action: 'AGENT_TOOL_CALLED',
      entityType: 'AgentRun',
      entityId: session.runId,
      runId: session.runId,
      beforeHash: null,
      afterHash: null,
      data: {
        tool: call.name,
        planStepId: call.planStepId,
        status: observation.ok ? 'OK' : readCode(observation),
        durationMs: request.durationMs,
        toolCallCount: session.toolCallCount,
      },
    };
  }

  /** A suspicious text on the trail: a cleaned piece of it, and nothing blocked. */
  private flagAudit(
    session: RunSession,
    { source, kind, patterns, snippet }: FlaggedText,
  ): Omit<AuditRecordInput, 'stepId'> {
    return {
      sppgId: session.ctx.sppgId,
      occurredAt: this.runtime.clock(),
      actorType: 'SYSTEM',
      actorId: null,
      actorRole: null,
      action: 'UNTRUSTED_TEXT_FLAGGED',
      entityType: 'AgentRun',
      entityId: session.runId,
      runId: session.runId,
      beforeHash: null,
      afterHash: null,
      data: { runId: session.runId, source, kind, patterns, snippet },
    };
  }

  /** Tells the panel, once the step that read the text is stored. */
  private emitFlags(
    session: RunSession,
    { sequence, flagged }: { sequence: number; flagged: readonly FlaggedText[] },
    emit: Emit,
  ): void {
    for (const { source, kind, patterns } of flagged) {
      emit({
        event: 'untrusted.flagged',
        runId: session.runId,
        at: this.now(),
        sequence,
        source,
        kind,
        patterns,
        summary: `Teks mencurigakan dari ${source} ditandai. Isinya dibaca sebagai data dan tidak dijalankan.`,
      });
    }
  }

  /** The tool's answer, after the checks that precede running it. */
  private async observe(request: {
    session: RunSession;
    call: LlmFunctionCall;
    scoped: ScopedArgs;
    allowed: ReadonlySet<ToolName>;
  }): Promise<ToolObservation> {
    const { session, call, scoped, allowed } = request;
    if (!allowed.has(call.name)) {
      return notAllowedObservation(call.name, session.phase);
    }
    const attempts = session.failuresOf(call.name);
    if (attempts > MAX_ARGUMENT_RETRIES_PER_STEP) {
      return retryExhaustedObservation(call.name, attempts);
    }

    session.countToolCall();
    if (!scoped.ok) {
      // Counted as a failure like any bad argument, so it cannot loop for ever.
      session.recordFailure(call.name);
      return dateOutOfScopeObservation(scoped.outside, session.serviceDates ?? []);
    }
    const misuse = findMisuse(session.goal, call);
    if (misuse !== null) {
      session.recordFailure(call.name);
      return errorObservation('INVALID_ARGUMENTS', misuse);
    }
    if (asksForG1(call) && !rulesPassed(session.sourcing)) {
      // Without this the model could answer a failed check by asking a human to
      // sign the failing plan, and the repair rounds would decide nothing.
      return complianceRequiredObservation(
        describeCompliance(session.sourcing),
        nextStep(session.sourcing),
      );
    }

    const outcome = await this.registry.runTool(call.name, call.args, session.ctx);
    if (!outcome.ok) {
      session.recordFailure(call.name);
      return errorObservation(outcome.error.code, outcome.error.message);
    }

    session.clearFailures(call.name);
    session.observeFacts(call.name, call.args, outcome.data);
    const observation = successObservation(outcome.data);
    const mayRepair = this.runtime.maxRepairRounds > 0;
    if (call.name === 'check_compliance' && mayRepair && rulesFailed(session.sourcing)) {
      observation.payload.petunjuk = repairGuidance(session.sourcing);
    }
    return observation;
  }

  // ---------------------------------------------------------- endings

  /**
   * What a turn without a tool call amounts to (KAN-28 decision 3).
   *
   * The end of the run once the approved orders are queued. Before that, a
   * reminder of what is still open, twice at most in each phase, and then a
   * stop that says so.
   */
  private async closeOrRemind(
    session: RunSession,
    turn: LlmTurnResult,
    emit: Emit,
  ): Promise<RunOutcome | null> {
    const open = findOpenWork(session.view());
    if (open === null) {
      return this.complete(session, turn, emit);
    }

    await this.recordModelMessage(session, turn);
    if (session.reminderCount >= MAX_CLOSING_REMINDERS) {
      return this.stop(
        session,
        {
          code: open.code,
          reason: `Model menutup run ${open.undone}, walau sudah diingatkan ${String(MAX_CLOSING_REMINDERS)} kali. ${open.state}`,
        },
        emit,
      );
    }

    session.reminderCount += 1;
    await this.tell(
      session,
      REMINDER_KIND,
      closingReminder({
        ...open,
        unanswered: functionCallNames(turn.content),
      }),
    );
    return null;
  }

  /**
   * Says something to the model and puts it on the record.
   *
   * Stored because it is not a fixed sentence: a resume that left these turns
   * out would replay a conversation that jumps from one model turn to the next,
   * and would forget how many reminders the run has had.
   */
  private async tell(session: RunSession, kind: string, content: LlmContent): Promise<void> {
    session.push(content);
    await this.note(session, kind, { content });
  }

  /** Tells the model what a person decided, and looks at the reason they gave. */
  private async tellDecision(
    session: RunSession,
    approval: ResumeInput['approval'],
    emit: Emit,
  ): Promise<void> {
    const { approved, approvalId, gate, reason } = approval;
    const suspicious =
      approved || reason === null
        ? null
        : flagAs(`${gate}/${approvalId}`, 'alasan_penolak', reason);
    const flagged = session.takeUnflagged(suspicious === null ? [] : [suspicious]);
    const content = approvalDecisionObservation(approval);
    session.push(content);
    const sequence = await this.note(session, DECISION_KIND, { content, flagged });
    this.emitFlags(session, { sequence, flagged }, emit);
  }

  /** Stores a turn no model produced, and says which step it became. */
  private async note(
    session: RunSession,
    kind: string,
    { content, flagged = [] }: { content: LlmContent | null; flagged?: readonly FlaggedText[] },
  ): Promise<number> {
    const sequence = session.nextSequence();
    await this.record(session, {
      agentRunId: session.runId,
      sequence,
      type: 'OBSERVATION',
      toolName: null,
      args: null,
      result: { jenis: kind },
      modelContent: content,
      isError: false,
      errorCode: null,
      errorMessage: null,
      startedAt: this.runtime.clock(),
      durationMs: 0,
      model: null,
      ...NO_TURN_COST,
      audit: null,
      alsoAudit: flagged.map((text) => this.flagAudit(session, text)),
    });
    return sequence;
  }

  private async complete(
    session: RunSession,
    turn: LlmTurnResult,
    emit: Emit,
  ): Promise<RunOutcome> {
    // The model stopped calling tools. If it also said nothing, it is asked
    // once for the closing summary: an empty answer is a model that ran out of
    // things to do, not a run with no result.
    let text = turn.text;
    if (text === null && !session.summaryRequested) {
      session.summaryRequested = true;
      session.push(toUserTextContent(summaryPromptFor(session.facts)));
      const closing = await this.turn(session, []);
      text = closing.text;
      await this.recordModelMessage(session, closing);
    } else {
      await this.recordModelMessage(session, turn);
    }
    return this.finish(session, text, emit);
  }

  /** Closes a run whose work is done, with the model's closing words if it had any. */
  private async finish(session: RunSession, text: string | null, emit: Emit): Promise<RunOutcome> {
    const summary = composeRunSummary(text, await this.withOutcomes(session));
    await this.runs.finishRun({
      sppgId: session.ctx.sppgId,
      runId: session.runId,
      status: transition('RUNNING', 'COMPLETED'),
      phase: session.phase,
      toolCallCount: session.toolCallCount,
      stoppedReason: null,
      errorCode: null,
      errorMessage: null,
      finishedAt: this.runtime.clock(),
      knownSteps: session.knownSteps,
    });
    emit({
      event: 'run.completed',
      runId: session.runId,
      at: this.now(),
      status: 'COMPLETED',
      phase: session.phase,
      toolCallCount: session.toolCallCount,
      summary,
    });
    return { status: 'COMPLETED', summary, toolCallCount: session.toolCallCount };
  }

  /**
   * The run's facts with where each payment or the claim stands now (T-43, T-49).
   *
   * What was queued leaves in the background within moments, so the summary
   * waits briefly for it. What takes longer is reported as still queued:
   * the wait makes the summary more useful, never less true.
   */
  private async withOutcomes(session: RunSession): Promise<RunFacts> {
    const { facts, approvalId } = session;
    const { payments, claim, matching, locked } = facts;
    if (locked !== null) {
      const row = await this.runs.findLock(session.ctx.periodId);
      return { ...facts, locked: { ...locked, ...row } };
    }
    if (payments !== null) {
      const invoiceIds = payments.queued.payments.map((payment) => payment.invoiceId);
      const outcomes = await waitFor(
        () => this.runs.findPaymentOutcomes(invoiceIds),
        (found) => found.every(({ status }) => status !== 'SCHEDULED'),
      );
      return { ...facts, payments: { ...payments, outcomes } };
    }
    if (claim !== null && approvalId !== null) {
      const outcome = await waitFor(
        () => this.runs.findClaimOutcome(approvalId),
        (found) => found?.status !== 'QUEUED',
      );
      return { ...facts, claim: { ...claim, outcome } };
    }
    if (matching !== null) {
      const outcomes = await this.runs.findMatchOutcomes(matching.invoiceIds);
      return { ...facts, matching: { ...matching, outcomes } };
    }
    return facts;
  }

  private async stop(session: RunSession, cause: StopCause, emit: Emit): Promise<RunOutcome> {
    await this.runs.finishRun({
      sppgId: session.ctx.sppgId,
      runId: session.runId,
      status: session.acting ? transition('RUNNING', 'STOPPED') : transition('PLANNING', 'STOPPED'),
      phase: session.acting ? session.phase : 'PLAN',
      toolCallCount: session.toolCallCount,
      stoppedReason: cause.reason,
      auditedReason: cause.auditedReason,
      errorCode: cause.code,
      errorMessage: null,
      finishedAt: this.runtime.clock(),
      knownSteps: session.knownSteps,
    });
    emit({
      event: 'run.stopped',
      runId: session.runId,
      at: this.now(),
      reason: cause.reason,
      reasonCode: cause.code,
      toolCallCount: session.toolCallCount,
    });
    return { status: 'STOPPED', summary: cause.reason, toolCallCount: session.toolCallCount };
  }

  private async fail(session: RunSession, error: unknown, emit: Emit): Promise<RunOutcome> {
    if (error instanceof RunTakenOverError) {
      throw error;
    }
    if (this.isInterrupted(session)) {
      return this.letGo(session);
    }
    if (session.isDelivered) {
      this.logger.warn(
        `Run ${session.runId} ditutup tanpa kata penutup dari model: ${String(error)}`,
      );
      return this.finish(session, null, emit);
    }
    if (error instanceof RunStopError) {
      return this.stop(session, { reason: error.message, code: error.code }, emit);
    }
    // A run that is out of time stopped; it did not fail.
    //
    // The limit used to be checked only between turns, so a turn that hung for
    // three minutes ran past five minutes unchallenged. The adapter now
    // abandons such a call, which arrives here as an error — and reporting
    // "the model did not answer" for a run whose real problem is that its time
    // is up would put the blame in the wrong place. The user sees the same
    // `run.stopped` reason they would have seen had the breach been noticed
    // one turn earlier (AI_AGENT.md §2, KAN-21 decision 3).
    const breach = findLimitBreach(session.progress(this.runtime.clock()), this.runtime.limits);
    if (breach?.limit === 'DURATION') {
      this.logger.warn(
        `Run ${session.runId} kehabisan waktu di tengah giliran; dihentikan, bukan digagalkan.`,
      );
      return this.stop(session, { reason: breach.reason, code: null }, emit);
    }

    const code = error instanceof LlmError ? error.code : 'RUN_FAILED';
    const ourMessage =
      error instanceof Error ? error.message : 'Run gagal karena kesalahan tak terduga.';
    // What the provider said, appended to what we said. The first live run
    // failed with a bare `INVALID_REQUEST`, and the reason for the 400 existed
    // nowhere: not in the log, not on the step, not in the event. A failure
    // nobody can read is a failure nobody can fix.
    const detail = error instanceof LlmError ? error.detail : null;
    const message = detail === null ? ourMessage : `${ourMessage} Pesan model: ${detail}`;
    this.logger.error(`Run ${session.runId} gagal: ${code} — ${message}`);
    // Where the provider's sentence goes, and where it does not.
    //
    // On the row and in the log, because that is the record somebody opens
    // when they want to know why a run died. Not in `run.failed`: a Gemini 400
    // can quote the field of the request it objected to, and the event feed is
    // pushed to every open panel the moment it happens, where nobody asked for
    // it. The run detail endpoint carries the diagnosis for whoever goes
    // looking (FRONTEND.md §5, SECURITY.md §3.7).

    await this.runs.finishRun({
      sppgId: session.ctx.sppgId,
      runId: session.runId,
      status: session.acting ? transition('RUNNING', 'FAILED') : transition('PLANNING', 'FAILED'),
      phase: session.acting ? session.phase : 'PLAN',
      toolCallCount: session.toolCallCount,
      stoppedReason: null,
      errorCode: code,
      errorMessage: message,
      finishedAt: this.runtime.clock(),
      knownSteps: session.knownSteps,
    });
    emit({
      event: 'run.failed',
      runId: session.runId,
      at: this.now(),
      errorCode: code,
      errorMessage: error instanceof LlmError ? ourMessage : SERVER_FAULT,
      toolCallCount: session.toolCallCount,
    });
    return { status: 'FAILED', summary: message, toolCallCount: session.toolCallCount };
  }

  // ----------------------------------------------------------- plumbing

  /** One model turn, appended to the history exactly as it arrived (§6). */
  private async turn(
    session: RunSession,
    tools: readonly { name: ToolName; description: string; parameters: Record<string, unknown> }[],
  ): Promise<LlmTurnResult> {
    const startedAt = this.runtime.clock();
    session.lastTurnStartedAt = startedAt;
    const result = await this.runtime.llm.generate({
      systemInstruction: session.systemPrompt,
      contents: session.history,
      tools,
      // What is left of the run, handed to the adapter so the limit bites
      // *inside* a turn as well as between turns. A model that has not
      // answered by the time the run is out of time has nothing useful left to
      // say (AI_AGENT.md §2, KAN-21 decision 3).
      budgetMs: this.remainingMs(session, startedAt),
      useFallback: session.useFallback,
      run: session.view(),
    });
    session.turnCount += 1;
    session.lastTurnMs = Math.max(0, this.runtime.clock().getTime() - startedAt.getTime());
    // An empty turn is not sent back: the API refuses a turn with no parts.
    if (!isEmptyTurn(result.content)) {
      session.push(result.content);
    }
    session.useFallback ||= result.usedFallback === true;

    if (result.model !== session.model) {
      // The fallback answered. Recorded on the run, because "which model said
      // this" is part of explaining a run afterwards (NFR-3).
      session.model = result.model;
      await this.runs.setModel(session.runId, result.model);
    }
    return result;
  }

  /** How long the run may still take, never below zero. */
  private remainingMs(session: RunSession, now: Date): number {
    const { elapsedMs } = session.progress(now);
    return Math.max(0, this.runtime.limits.maxRunMs - elapsedMs);
  }

  private async recordModelMessage(session: RunSession, turn: LlmTurnResult): Promise<void> {
    await this.record(session, {
      agentRunId: session.runId,
      sequence: session.nextSequence(),
      type: 'MODEL_MESSAGE',
      toolName: null,
      args: null,
      result: { teks: turn.text },
      modelContent: turn.content,
      isError: false,
      errorCode: null,
      errorMessage: null,
      startedAt: session.lastTurnStartedAt,
      durationMs: session.lastTurnMs,
      model: turn.model,
      ...turnCost(turn, session),
      // No event: a model message changes nothing. The run's own ending is
      // recorded by `finishRun`.
      audit: null,
    });
  }

  private now(): string {
    return this.runtime.clock().toISOString();
  }
}

/** Reads until it is settled, or until the wait is over with whatever is true then. */
async function waitFor<T>(read: () => Promise<T>, isSettled: (found: T) => boolean): Promise<T> {
  for (let poll = 0; ; poll += 1) {
    const found = await read();
    if (poll >= OUTCOME_POLLS || isSettled(found)) {
      return found;
    }
    await new Promise((resolve) => setTimeout(resolve, OUTCOME_POLL_MS));
  }
}

/** Why this run may not make this call, or null when it may. */
function findMisuse(goal: string, { name, args }: LlmFunctionCall): string | null {
  switch (name) {
    case 'request_approval':
      return findGateMisuse(goal, args);
    case 'match_invoice':
      return findMatchMisuse(goal, args);
    default:
      return null;
  }
}

/** What no further turn of a closing run could put right, and what to say of each. */
const CLOSING_OBSTACLES = {
  PERIOD_LOCKED: 'Periode sudah dikunci.',
  PERIOD_NOT_CLOSABLE: 'Periode belum bisa dikunci.',
  APPROVAL_HASH_MISMATCH: 'Data periode berubah setelah G5 disetujui. Periode tetap terbuka.',
} as const;

/**
 * Why a closing run ends here, or null when it may go on.
 *
 * The work that is missing belongs to other runs, so a report with open items
 * ends this one as a refused G5 would. The trail gets our own sentence only:
 * the reason itself can name a supplier's bill.
 */
function findClosingObstacle(
  goal: string,
  tool: ToolName,
  observation: ToolObservation,
): StopCause | null {
  if (!isClosingRun(goal)) {
    return null;
  }
  if (observation.ok) {
    const report =
      tool === 'draft_period_report'
        ? DraftPeriodReportResultSchema.safeParse(observation.payload.hasil).data
        : undefined;
    return report === undefined || report.openItems.length === 0
      ? null
      : {
          code: 'PERIOD_NOT_CLOSABLE',
          reason: `Periode ${String(report.periodSequence)} belum bisa dikunci, masih ada ${String(report.openItems.length)} pekerjaan: ${describeOpenItems(report.openItems)}.`,
          auditedReason: `${CLOSING_OBSTACLES.PERIOD_NOT_CLOSABLE} Pekerjaan terbuka: ${String(report.openItems.length)}.`,
        };
  }
  const code = readCode(observation);
  switch (code) {
    case 'PERIOD_LOCKED':
    case 'PERIOD_NOT_CLOSABLE':
      return { code, reason: readMessage(observation), auditedReason: CLOSING_OBSTACLES[code] };
    case 'APPROVAL_HASH_MISMATCH':
      return {
        code: 'PERIOD_NOT_LOCKED',
        reason: `${CLOSING_OBSTACLES[code]} Mulai run penutupan baru untuk menyusun laporan yang sekarang.`,
        auditedReason: CLOSING_OBSTACLES[code],
      };
    default:
      return null;
  }
}

function summaryPromptFor(facts: RunFacts): string {
  if (facts.locked !== null) {
    return CLOSE_SUMMARY_PROMPT;
  }
  if (facts.claim !== null) {
    return CLAIM_SUMMARY_PROMPT;
  }
  if (facts.payments !== null) {
    return PAYMENT_SUMMARY_PROMPT;
  }
  return facts.matching === null ? FINAL_SUMMARY_PROMPT : MATCH_SUMMARY_PROMPT;
}

function interrupted(session: RunSession): RunOutcome {
  return {
    status: 'INTERRUPTED',
    summary: 'Run terputus dan menunggu dilanjutkan.',
    toolCallCount: session.toolCallCount,
  };
}

/**
 * The gate `request_approval` opened, read back off its own result.
 *
 * Parsed rather than cast, and `null` when it does not parse: the loop then
 * carries on instead of announcing an approval nobody can open. The shape comes
 * from `packages/shared`, so the event the panel receives and the result the
 * tool returned are checked against one schema.
 */
function readApprovalResult(
  payload: Record<string, unknown>,
): z.infer<typeof RequestApprovalResultSchema> | null {
  const parsed = RequestApprovalResultSchema.safeParse(payload.hasil);
  return parsed.success ? parsed.data : null;
}

/** Whether this call asks for the gate that ends sourcing. */
function asksForG1(call: LlmFunctionCall): boolean {
  const { args } = call;
  return (
    call.name === 'request_approval' &&
    typeof args === 'object' &&
    args !== null &&
    'gate' in args &&
    args.gate === 'G1'
  );
}

function readCode(observation: ToolObservation): string {
  const code = observation.payload.kode;
  return typeof code === 'string' ? code : 'TOOL_ERROR';
}

function readMessage(observation: ToolObservation): string {
  const message = observation.payload.pesan;
  return typeof message === 'string' ? message : 'Tool gagal tanpa pesan.';
}

/** One short Indonesian line for the panel, never the result itself. */
function summarise(toolName: ToolName, observation: ToolObservation): string {
  if (!observation.ok) {
    return `${toolName} ditolak: ${readCode(observation)}`;
  }
  return `${toolName} selesai`;
}
