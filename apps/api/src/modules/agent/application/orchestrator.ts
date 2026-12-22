import { Injectable, Logger } from '@nestjs/common';
import type { z } from 'zod';
import {
  parseAgentPlan,
  RequestApprovalResultSchema,
  type AgentEvent,
  type AgentPhase,
  type AgentPlan,
  type ToolName,
} from '@dapurjaga/shared';

import type { AuditRecordInput } from '../../audit/domain/event.js';
import type { ToolContext } from '../../tools/domain/context.js';
import { ToolRegistryService } from '../../tools/tool-registry.service.js';
import {
  findLimitBreach,
  MAX_ARGUMENT_RETRIES_PER_STEP,
  MAX_PLAN_RETRIES,
} from '../domain/limits.js';
import {
  LlmError,
  type LlmContent,
  type LlmFunctionCall,
  type LlmTurnResult,
  type LlmUsage,
} from '../domain/llm-port.js';
import {
  approvalDecisionObservation,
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
import { rebuildConversation } from '../domain/resume.js';
import {
  composeRunSummary,
  readAllocationFacts,
  readVerdict,
  type RunFacts,
} from '../domain/run-summary.js';
import { transition } from '../domain/run-state.js';
import { AgentRunRepository } from '../infrastructure/agent-run.repository.js';
import { AgentRuntime } from '../infrastructure/agent-runtime.js';
import {
  buildPlanRetryPrompt,
  buildSystemPrompt,
  FINAL_SUMMARY_PROMPT,
  PROMPT_VERSION,
} from '../prompts/system.js';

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
 * The loop ends `COMPLETED` once the model stops calling tools and writes its
 * summary — or `WAITING_APPROVAL` when it calls `request_approval`, which is
 * the other way out and the one the golden run now takes (T-38). A paused run
 * is not finished: no closing event is written, the stream stays open, and
 * `resume()` picks the same conversation up once a human has decided.
 */

export interface RunInput {
  runId: string;
  goal: string;
  serviceDates: readonly string[];
  sppgName: string;
  ctx: ToolContext;
}

/** What `resume` needs: the paused run, and the decision it was waiting on. */
export interface ResumeInput extends RunInput {
  approval: {
    gate: string;
    approvalId: string;
    approved: boolean;
    reason: string | null;
  };
}

/** Where the run got to, for the caller that started it. */
export interface RunOutcome {
  status: 'COMPLETED' | 'FAILED' | 'STOPPED' | 'WAITING_APPROVAL';
  summary: string;
  toolCallCount: number;
}

type Emit = (event: AgentEvent) => void;

/** The phase a run works in for this checkpoint. EXECUTE arrives with T-39. */
const WORKING_PHASE: AgentPhase = 'SOURCE';

@Injectable()
export class Orchestrator {
  private readonly logger = new Logger(Orchestrator.name);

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
    const session = new RunSession(input, this.runtime.clock());
    try {
      this.runtime.assertModeSupported();
      const plan = await this.plan(session, emit);
      await this.runs.setStatus(session.runId, transition('PLANNING', 'RUNNING'), WORKING_PHASE);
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
      return await this.act(session, emit);
    } catch (error) {
      return this.fail(session, error, emit);
    }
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

      await this.runs.recordStep({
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
        promptTokens: turn.usage?.promptTokens ?? null,
        responseTokens: turn.usage?.responseTokens ?? null,
        thoughtTokens: turn.usage?.thoughtTokens ?? null,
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
    const tools = this.registry.getDeclarations(WORKING_PHASE);
    const allowed = new Set(tools.map((tool) => tool.name));

    for (;;) {
      const breach = findLimitBreach(session.progress(this.runtime.clock()), this.runtime.limits);
      if (breach !== null) {
        return this.stop(session, breach.reason, emit);
      }

      const turn = await this.turn(session, tools);
      const call = turn.functionCalls[0] ?? null;

      if (call === null) {
        return this.complete(session, turn, emit);
      }

      const paused = await this.handleCall({
        session,
        call,
        allowed,
        emit,
        turnContent: turn.content,
        deferred: turn.functionCalls.slice(1),
        usage: turn.usage,
      });
      if (paused !== null) {
        return paused;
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
   * The decision arrives as one plain observation and nothing more — what the
   * agent does about a rejection is T-40's.
   */
  public async resume(input: ResumeInput, emit: Emit): Promise<RunOutcome> {
    const session = new RunSession(input, this.runtime.clock());
    try {
      this.runtime.assertModeSupported();
      const stored = await this.runs.findStepsForResume(input.runId);
      const replayed = rebuildConversation(stored);
      session.restore(replayed);
      session.push(approvalDecisionObservation(input.approval));

      await this.runs.setStatus(session.runId, transition('RESUMABLE', 'RUNNING'), WORKING_PHASE);
      return await this.act(session, emit);
    } catch (error) {
      return this.fail(session, error, emit);
    }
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
    /** The model turn that made this call, kept so a resume can replay it. */
    turnContent: LlmContent;
    /** The other calls in the same turn, which this loop does not run. */
    deferred: readonly LlmFunctionCall[];
    /**
     * What the turn that made this call cost.
     *
     * Recorded on the step, which it was not before: every tool-call row said
     * `promptTokens: null`, so a run's tokens and its thinking time were
     * invisible on exactly the eight rows that spend them (KAN-21 decision 4).
     */
    usage: LlmUsage | null;
  }): Promise<RunOutcome | null> {
    const { session, call, emit } = request;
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
    const observation = await this.observe(session, call, request.allowed);
    const durationMs = Math.max(0, this.runtime.clock().getTime() - startedAt);

    await this.runs.recordStep({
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
      modelContent: request.turnContent,
      isError: !observation.ok,
      errorCode: observation.ok ? null : readCode(observation),
      errorMessage: observation.ok ? null : readMessage(observation),
      startedAt: new Date(startedAt),
      durationMs,
      model: session.model,
      promptTokens: request.usage?.promptTokens ?? null,
      responseTokens: request.usage?.responseTokens ?? null,
      thoughtTokens: request.usage?.thoughtTokens ?? null,
      audit: this.toolAudit({ session, call, observation, durationMs }),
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

    session.push(toFunctionResponseContent(call.name, observation));

    // Gemini can answer with more than one call in a turn. Only the first is
    // run, but every one of them is answered: a `functionCall` left without a
    // `functionResponse` makes the *next* request illegal, and the run would
    // then die on a 400 that names none of this (KAN-21).
    for (const other of request.deferred) {
      session.push(toFunctionResponseContent(other.name, declinedObservation(other.name)));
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

  /** The tool's answer, after the two checks that precede running it. */
  private async observe(
    session: RunSession,
    call: LlmFunctionCall,
    allowed: ReadonlySet<ToolName>,
  ): Promise<ToolObservation> {
    if (!allowed.has(call.name)) {
      return notAllowedObservation(call.name, WORKING_PHASE);
    }
    const attempts = session.failuresOf(call.name);
    if (attempts > MAX_ARGUMENT_RETRIES_PER_STEP) {
      return retryExhaustedObservation(call.name, attempts);
    }

    session.countToolCall();
    const outcome = await this.registry.runTool(call.name, call.args, session.ctx);
    if (!outcome.ok) {
      session.recordFailure(call.name);
      return errorObservation(outcome.error.code, outcome.error.message);
    }

    session.clearFailures(call.name);
    session.observeFacts(call.name, outcome.data);
    return successObservation(outcome.data);
  }

  // ---------------------------------------------------------- endings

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
      session.push(toUserTextContent(FINAL_SUMMARY_PROMPT));
      const closing = await this.turn(session, []);
      text = closing.text;
      await this.recordModelMessage(session, closing);
    } else {
      await this.recordModelMessage(session, turn);
    }

    const summary = composeRunSummary(text, session.facts);
    await this.runs.finishRun({
      sppgId: session.ctx.sppgId,
      runId: session.runId,
      status: transition('RUNNING', 'COMPLETED'),
      phase: WORKING_PHASE,
      toolCallCount: session.toolCallCount,
      stoppedReason: null,
      errorCode: null,
      errorMessage: null,
      finishedAt: this.runtime.clock(),
    });
    emit({
      event: 'run.completed',
      runId: session.runId,
      at: this.now(),
      status: 'COMPLETED',
      phase: WORKING_PHASE,
      toolCallCount: session.toolCallCount,
      summary,
    });
    return { status: 'COMPLETED', summary, toolCallCount: session.toolCallCount };
  }

  private async stop(session: RunSession, reason: string, emit: Emit): Promise<RunOutcome> {
    await this.runs.finishRun({
      sppgId: session.ctx.sppgId,
      runId: session.runId,
      status: session.acting ? transition('RUNNING', 'STOPPED') : transition('PLANNING', 'STOPPED'),
      phase: session.acting ? WORKING_PHASE : 'PLAN',
      toolCallCount: session.toolCallCount,
      stoppedReason: reason,
      errorCode: null,
      errorMessage: null,
      finishedAt: this.runtime.clock(),
    });
    emit({
      event: 'run.stopped',
      runId: session.runId,
      at: this.now(),
      reason,
      toolCallCount: session.toolCallCount,
    });
    return { status: 'STOPPED', summary: reason, toolCallCount: session.toolCallCount };
  }

  private async fail(session: RunSession, error: unknown, emit: Emit): Promise<RunOutcome> {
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
      return this.stop(session, breach.reason, emit);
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
      phase: session.acting ? WORKING_PHASE : 'PLAN',
      toolCallCount: session.toolCallCount,
      stoppedReason: null,
      errorCode: code,
      errorMessage: message,
      finishedAt: this.runtime.clock(),
    });
    emit({
      event: 'run.failed',
      runId: session.runId,
      at: this.now(),
      errorCode: code,
      errorMessage: ourMessage,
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
    });
    session.lastTurnMs = Math.max(0, this.runtime.clock().getTime() - startedAt.getTime());
    session.push(result.content);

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
    await this.runs.recordStep({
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
      promptTokens: turn.usage?.promptTokens ?? null,
      responseTokens: turn.usage?.responseTokens ?? null,
      thoughtTokens: turn.usage?.thoughtTokens ?? null,
      // No event: a model message changes nothing. The run's own ending is
      // recorded by `finishRun`.
      audit: null,
    });
  }

  private now(): string {
    return this.runtime.clock().toISOString();
  }
}

/**
 * One run's mutable state, kept out of the orchestrator so the loop reads as a
 * loop and not as bookkeeping.
 */
class RunSession {
  public readonly runId: string;
  public readonly ctx: ToolContext;
  public readonly systemPrompt: string;
  public readonly history: LlmContent[] = [];
  public facts: RunFacts = { allocation: null, verdict: null };
  public toolCallCount = 0;
  public lastTurnMs = 0;
  public lastTurnStartedAt: Date | null = null;
  public model = '';
  public acting = false;
  public summaryRequested = false;
  public plan: AgentPlan | null = null;

  private sequence = 0;
  private readonly failures = new Map<ToolName, number>();

  public constructor(
    input: RunInput,
    private readonly startedAt: Date,
  ) {
    this.runId = input.runId;
    this.ctx = input.ctx;
    this.systemPrompt = buildSystemPrompt({
      goal: input.goal,
      serviceDates: input.serviceDates,
      sppgName: input.sppgName,
      ruleConfigVersion: input.ctx.ruleConfigVersion,
    });
  }

  public push(content: LlmContent): void {
    this.history.push(content);
  }

  public nextSequence(): number {
    const next = this.sequence;
    this.sequence += 1;
    return next;
  }

  public startActing(plan: AgentPlan): void {
    this.plan = plan;
    this.acting = true;
  }

  /**
   * Puts a replayed conversation back in place (T-38 decision 6).
   *
   * The tool-call count comes back with it, so a run that paused after thirty
   * calls still stops at forty rather than getting a fresh budget every time
   * somebody approves something (AI_AGENT.md §2).
   */
  public restore(replayed: {
    history: LlmContent[];
    toolCallCount: number;
    nextSequence: number;
  }): void {
    this.history.push(...replayed.history);
    this.toolCallCount = replayed.toolCallCount;
    this.sequence = replayed.nextSequence;
    this.acting = true;
  }

  public countToolCall(): void {
    this.toolCallCount += 1;
  }

  public progress(now: Date): { toolCallCount: number; elapsedMs: number } {
    return {
      toolCallCount: this.toolCallCount,
      elapsedMs: Math.max(0, now.getTime() - this.startedAt.getTime()),
    };
  }

  public failuresOf(toolName: ToolName): number {
    return this.failures.get(toolName) ?? 0;
  }

  public recordFailure(toolName: ToolName): void {
    this.failures.set(toolName, this.failuresOf(toolName) + 1);
  }

  public clearFailures(toolName: ToolName): void {
    this.failures.delete(toolName);
  }

  /** Keeps the two numbers the closing summary must not get from the model. */
  public observeFacts(toolName: ToolName, data: unknown): void {
    if (toolName === 'allocate_suppliers') {
      this.facts = { ...this.facts, allocation: readAllocationFacts(data) };
    }
    if (toolName === 'check_compliance') {
      this.facts = { ...this.facts, verdict: readVerdict(data) };
    }
  }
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
