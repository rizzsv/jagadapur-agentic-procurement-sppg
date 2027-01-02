import type { AgentPhase, AgentPlan, ToolName } from '@dapurjaga/shared';

import type { ToolContext } from '../../tools/domain/context.js';
import { workingPhase } from '../domain/closing.js';
import type { LastToolCall, LlmContent, RunView } from '../domain/llm-port.js';
import type { ResumedConversation, StoredStep } from '../domain/resume.js';
import { findSuspiciousTexts, type FlaggedText } from '../domain/outside-text.js';
import { isMatchRun } from '../domain/match-run.js';
import { resolveServiceDates } from '../domain/rule-based-plan.js';
import {
  EMPTY_RUN_FACTS,
  readAllocationFacts,
  readLock,
  readMatches,
  readQueuedClaim,
  readQueuedOrders,
  readQueuedPayments,
  readVerdict,
  type RunFacts,
} from '../domain/run-summary.js';
import {
  INITIAL_SOURCING_PROGRESS,
  observeSourcing,
  readToolData,
  type SourcingProgress,
} from '../domain/sourcing-progress.js';
import { buildSystemPrompt } from '../prompts/system.js';

export interface RunInput {
  runId: string;
  goal: string;
  serviceDates: readonly string[];
  sppgName: string;
  ctx: ToolContext;
}

/** How a stored closing reminder is recognised when a run is resumed. */
export const REMINDER_KIND = 'PENGINGAT';

/** The steps that are one model turn each. */
const MODEL_STEP_TYPES: readonly string[] = ['PLAN', 'MODEL_MESSAGE', 'TOOL_CALL'];

/**
 * One run's mutable state, kept out of the orchestrator so the loop reads as a
 * loop and not as bookkeeping.
 *
 * Everything that limits a run is counted here and restored from `AgentStep` on
 * a resume, so "twice per run" keeps meaning per run and not per process.
 */
export class RunSession {
  public readonly runId: string;
  public readonly ctx: ToolContext;
  public readonly systemPrompt: string;
  /** The days this run is about: empty for the whole period, null when unclear. */
  public readonly serviceDates: readonly string[] | null;
  public readonly history: LlmContent[] = [];
  public facts: RunFacts = EMPTY_RUN_FACTS;
  public sourcing: SourcingProgress = INITIAL_SOURCING_PROGRESS;
  public toolCallCount = 0;
  public lastTurnMs = 0;
  public lastTurnStartedAt: Date | null = null;
  public model = '';
  public acting = false;
  public summaryRequested = false;
  public plan: AgentPlan | null = null;
  /** What a human decided about the gate this run asked for. */
  public gate: RunView['gate'] = 'NONE';
  public approvalId: string | null = null;
  public lastCall: LastToolCall | null = null;
  /** Model turns taken, every resume of the run included. */
  public turnCount = 0;
  /** Times the model has been told, in this phase, the run may not close yet. */
  public reminderCount = 0;
  /** Set once the primary model has failed in this run (KAN-28 decision 7). */
  public useFallback = false;
  /** What the process had lost when this work began (`ProcessPulse`). */
  public lostMsAtStart = 0;

  /** Steps of this run known to be in the database (`RunTakenOverError`). */
  public knownSteps = 0;

  private sequence = 0;
  /** Sources already flagged in this run, so each is reported once. */
  private readonly flaggedSources = new Set<string>();
  private readonly failures = new Map<ToolName, number>();

  public constructor(
    private readonly input: RunInput,
    private readonly startedAt: Date,
  ) {
    this.runId = input.runId;
    this.ctx = input.ctx;
    // The goal's own dates when the request names none. Told "the whole
    // period" for a goal about one day, the live run of 25 December shopped
    // for ten days, and a whole period cannot pass R1 (KAN-24).
    this.serviceDates = resolveServiceDates(input);
    this.systemPrompt = buildSystemPrompt({
      goal: input.goal,
      serviceDates: this.serviceDates,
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

  /** Numbers new steps after the ones an interrupted attempt already stored. */
  public continueSequence(next: number): void {
    this.sequence = next;
    this.knownSteps = next;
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
  public restore(
    replayed: ResumedConversation,
    steps: readonly StoredStep[],
    models: { model: string; fallbackModel: string },
  ): void {
    this.history.push(...replayed.history);
    this.toolCallCount = replayed.toolCallCount;
    this.continueSequence(replayed.nextSequence);
    this.acting = true;

    for (const { toolName, args, result, isError } of steps) {
      if (toolName !== null && !isError) {
        const data = readToolData(result);
        this.observeFacts(toolName, args, data);
        this.takeUnflagged(findSuspiciousTexts(toolName, data));
      }
    }
    const turns = steps.filter((step) => MODEL_STEP_TYPES.includes(step.type));
    this.turnCount = turns.length;
    this.model = turns.at(-1)?.model ?? '';
    this.reminderCount = steps.filter((step) => isKind(step, REMINDER_KIND)).length;
    this.useFallback = steps.some((step) => isFallbackModel(step.model ?? null, models));
  }

  public get goal(): string {
    return this.input.goal;
  }

  /** The phase the run works in once its plan is accepted. */
  public get phase(): AgentPhase {
    return workingPhase({ gate: this.gate, goal: this.goal });
  }

  /**
   * Whether the run's work is done: what was approved is in the outbox, or the
   * bills it had to match are matched. Only the closing words are left then, so
   * nothing that goes wrong may end the run as if it had not happened.
   */
  public get isDelivered(): boolean {
    const { queued, payments, claim, matching, locked } = this.facts;
    return (
      queued !== null ||
      payments !== null ||
      claim !== null ||
      locked !== null ||
      // In a payment run matching is only the way to G4.
      (matching !== null && isMatchRun(this.goal))
    );
  }

  /** Takes in what a human decided about the pending gate. */
  public decideGate(decision: { approved: boolean; approvalId: string; gate: string }): void {
    if (decision.gate === 'G2') {
      this.gate = decision.approved ? 'NONE' : 'REJECTED';
      this.sourcing = { ...this.sourcing, compliance: null };
      return;
    }
    this.gate = decision.approved ? 'APPROVED' : 'REJECTED';
    this.approvalId = decision.approvalId;
    if (decision.approved) {
      // Sending is work of its own. Reminders spent on sourcing must not stop
      // a run whose approved orders only need one more nudge (T-39).
      this.reminderCount = 0;
    }
  }

  /** The run as a planner that is not a language model reads it. */
  public view(): RunView {
    return {
      runId: this.runId,
      sppgId: this.ctx.sppgId,
      goal: this.input.goal,
      serviceDates: this.input.serviceDates,
      turnIndex: this.turnCount,
      acting: this.acting,
      gate: this.gate,
      approvalId: this.approvalId,
      lastCall: this.lastCall,
      sourcing: this.sourcing,
      model: this.model,
    };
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

  /** The texts whose source this run has not flagged yet, flagged from now on. */
  public takeUnflagged(texts: readonly FlaggedText[]): FlaggedText[] {
    const fresh = texts.filter(({ source }) => !this.flaggedSources.has(source));
    fresh.forEach(({ source }) => this.flaggedSources.add(source));
    return fresh;
  }

  /** Keeps what the run may say about itself without asking the model. */
  public observeFacts(toolName: string, args: unknown, data: unknown): void {
    this.sourcing = observeSourcing(this.sourcing, { toolName, args, data });
    if (toolName === 'allocate_suppliers') {
      this.facts = { ...this.facts, allocation: readAllocationFacts(data) };
    }
    if (toolName === 'check_compliance') {
      this.facts = { ...this.facts, verdict: readVerdict(data) };
    }
    if (toolName === 'send_purchase_orders') {
      this.facts = { ...this.facts, queued: readQueuedOrders(data) };
    }
    if (toolName === 'schedule_payment') {
      this.facts = { ...this.facts, payments: readQueuedPayments(data) };
    }
    if (toolName === 'propose_return') {
      this.facts = { ...this.facts, claim: readQueuedClaim(data) };
    }
    if (toolName === 'lock_period') {
      this.facts = { ...this.facts, locked: readLock(data) };
    }
    if (toolName === 'match_invoice') {
      this.facts = { ...this.facts, matching: readMatches(this.facts.matching, data) };
    }
  }
}

/** Whether a stored step is this kind of note from the orchestrator. */
export function isKind(step: StoredStep, kind: string): boolean {
  const { result } = step;
  return (
    step.type === 'OBSERVATION' &&
    typeof result === 'object' &&
    result !== null &&
    'jenis' in result &&
    result.jenis === kind
  );
}

/**
 * Whether a recorded model name is the fallback's.
 *
 * Compared by prefix because Gemini reports a version (`…-lite-001`) where the
 * env names a model. The longer configured name wins, so a primary whose name
 * starts with the fallback's is not mistaken for it.
 */
function isFallbackModel(
  recorded: string | null,
  models: { model: string; fallbackModel: string },
): boolean {
  if (!recorded?.startsWith(models.fallbackModel)) {
    return false;
  }
  return !recorded.startsWith(models.model) || models.fallbackModel.length > models.model.length;
}
