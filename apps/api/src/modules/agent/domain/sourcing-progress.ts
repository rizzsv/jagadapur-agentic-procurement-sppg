/**
 * How far the sourcing phase has really got (KAN-28 decisions 3 and 4).
 *
 * Read out of tool results as they arrive and never out of what the model says
 * about them. The live run of 22 December closed itself with a summary while
 * its last `check_compliance` said `NEEDS_EXCEPTION`; the loop believed it,
 * because the loop had nothing of its own to compare the summary with. This is
 * that something: the last verdict, which rules failed on which commodities,
 * and how many repair rounds have been spent.
 *
 * It is a pure function of the steps, so a run resumed hours later in another
 * process rebuilds the same state from `AgentStep` and the limits keep meaning
 * "per run" rather than "per process".
 *
 * Pure module (ARCHITECTURE.md §3): no clock, no I/O.
 */

import {
  ComplianceVerdictSchema,
  RuleResultSchema,
  type ComplianceVerdict,
  type RuleCode,
} from '@dapurjaga/shared';
import { z } from 'zod';

import { MAX_REPAIR_ROUNDS } from './limits.js';

/** One rule that is in the way, and the commodities it is in the way of. */
export interface RuleFailure {
  rule: RuleCode;
  /** Empty for a rule that judges the whole plan, such as R2. */
  ingredientCodes: readonly string[];
}

export interface ComplianceState {
  verdict: ComplianceVerdict;
  failures: readonly RuleFailure[];
  /** The tool cut its findings list, so the failures may not be all of them. */
  truncated: boolean;
}

export interface SourcingProgress {
  /** The last SOURCE check, or null when none has run. */
  compliance: ComplianceState | null;
  /** Whether the drafts were rewritten after that check. */
  draftsChanged: boolean;
  /** Reallocate-and-recheck rounds spent after a failed check. */
  repairRounds: number;
}

export const INITIAL_SOURCING_PROGRESS: SourcingProgress = {
  compliance: null,
  draftsChanged: false,
  repairRounds: 0,
};

const FAILING_VERDICTS: readonly ComplianceVerdict[] = ['NEEDS_EXCEPTION', 'BLOCKED'];
const PASSING_VERDICTS: readonly ComplianceVerdict[] = ['PASS', 'PASS_WITH_WARNINGS'];
const FAILING_OUTCOMES: readonly string[] = ['HOLD', 'BLOCK', 'REJECT'];

/** Most commodity codes one rule lists before the rest are counted. */
const LISTED_CODES_LIMIT = 10;

const ComplianceResultSchema = z.looseObject({
  verdict: ComplianceVerdictSchema,
  findings: z.array(z.unknown()).default([]),
  truncated: z.boolean().default(false),
});

/** One successful tool call, folded into the state. */
export function observeSourcing(
  progress: SourcingProgress,
  call: { toolName: string; args: unknown; data: unknown },
): SourcingProgress {
  if (call.toolName === 'allocate_suppliers') {
    return { ...progress, draftsChanged: true };
  }
  if (call.toolName !== 'check_compliance' || isSettlePhase(call.args)) {
    return progress;
  }
  const parsed = ComplianceResultSchema.safeParse(call.data);
  if (!parsed.success) {
    return progress;
  }

  // G1 covers every draft of the period, so a check of some of them cannot
  // pass on behalf of the rest. A failure in part of the plan still counts.
  if (isPartialCheck(call.args) && !FAILING_VERDICTS.includes(parsed.data.verdict)) {
    return progress;
  }

  const compliance: ComplianceState = {
    verdict: parsed.data.verdict,
    failures: readFailures(parsed.data.findings),
    truncated: parsed.data.truncated,
  };
  // A round is a new plan judged after a failed one. Asking again about the
  // same drafts repairs nothing, and counting it would end a run that has not
  // yet tried.
  const finishedRound = rulesFailed(progress) && progress.draftsChanged;
  return {
    compliance,
    draftsChanged: false,
    repairRounds: progress.repairRounds + (finishedRound ? 1 : 0),
  };
}

/** One stored tool call, as `AgentStep` keeps it. */
export interface StoredToolCall {
  toolName: string | null;
  args?: unknown;
  /** The observation the model was sent, with the tool's answer in `hasil`. */
  result: unknown;
  isError: boolean;
}

/** The same state, rebuilt from the steps of a run. */
export function readSourcingProgress(steps: readonly StoredToolCall[]): SourcingProgress {
  let progress = INITIAL_SOURCING_PROGRESS;
  for (const { toolName, args, result, isError } of steps) {
    if (toolName !== null && !isError) {
      progress = observeSourcing(progress, { toolName, args, data: readToolData(result) });
    }
  }
  return progress;
}

/** What the tool answered, out of the observation that carried it. */
export function readToolData(result: unknown): unknown {
  const parsed = z.looseObject({ hasil: z.unknown() }).safeParse(result);
  return parsed.success ? parsed.data.hasil : null;
}

/** Whether the last check found something in the way. */
export function rulesFailed(progress: SourcingProgress): boolean {
  return progress.compliance !== null && FAILING_VERDICTS.includes(progress.compliance.verdict);
}

/** Whether the drafts as they now stand have passed the rules. */
export function rulesPassed(progress: SourcingProgress): boolean {
  return (
    progress.compliance !== null &&
    !progress.draftsChanged &&
    PASSING_VERDICTS.includes(progress.compliance.verdict)
  );
}

/** Whether the rules still fail with every repair round spent. */
export function repairsExhausted(progress: SourcingProgress): boolean {
  return (
    rulesFailed(progress) && !progress.draftsChanged && progress.repairRounds >= MAX_REPAIR_ROUNDS
  );
}

/** The last check in one line, every code of it from the tool's own findings. */
export function describeCompliance(progress: SourcingProgress): string {
  const { compliance } = progress;
  if (compliance === null) {
    return 'check_compliance belum pernah dijalankan.';
  }
  const failures = compliance.failures.map(describeFailure).join('; ');
  const cut = compliance.truncated ? '; daftar temuan terpotong' : '';
  const detail = failures === '' ? '' : ` (${failures}${cut})`;
  return `check_compliance terakhir: ${compliance.verdict}${detail}.`;
}

/** What to do about a failed check, sent to the model with the check itself. */
export function repairGuidance(progress: SourcingProgress): string {
  return `Aturan belum lolos. Ganti pemasok atau varian: lengkapi penawaran bila perlu, jalankan allocate_suppliers lagi, lalu check_compliance fase SOURCE tanpa poDraftIds. Putaran perbaikan terpakai ${String(progress.repairRounds)} dari ${String(MAX_REPAIR_ROUNDS)}.`;
}

/** The single next step the state calls for. */
export function nextStep(progress: SourcingProgress): string {
  if (progress.draftsChanged) {
    return 'Draf PO yang sekarang belum diperiksa seluruhnya. Panggil check_compliance fase SOURCE tanpa poDraftIds.';
  }
  if (rulesFailed(progress)) {
    return repairGuidance(progress);
  }
  if (rulesPassed(progress)) {
    return 'Panggil request_approval dengan gate G1.';
  }
  return 'Lengkapi penawaran semua bahan, jalankan allocate_suppliers, lalu check_compliance fase SOURCE tanpa poDraftIds.';
}

function isSettlePhase(args: unknown): boolean {
  return z.looseObject({ phase: z.literal('SETTLE') }).safeParse(args).success;
}

/** Whether the check named its drafts instead of judging all of them. */
function isPartialCheck(args: unknown): boolean {
  return z.looseObject({ poDraftIds: z.array(z.unknown()) }).safeParse(args).success;
}

/** The findings in the way, grouped by rule in the order the engine gave them. */
function readFailures(findings: readonly unknown[]): RuleFailure[] {
  const codesByRule = new Map<RuleCode, Set<string>>();
  for (const finding of findings) {
    const parsed = RuleResultSchema.safeParse(finding);
    if (!parsed.success) {
      continue;
    }
    const { rule, outcome, excepted, subject } = parsed.data;
    if (excepted || !FAILING_OUTCOMES.includes(outcome)) {
      continue;
    }
    const codes = codesByRule.get(rule) ?? new Set<string>();
    if (subject.ingredientCode !== undefined) {
      codes.add(subject.ingredientCode);
    }
    codesByRule.set(rule, codes);
  }
  return [...codesByRule.entries()].map(([rule, codes]) => ({
    rule,
    ingredientCodes: [...codes].sort(),
  }));
}

function describeFailure(failure: RuleFailure): string {
  const { rule, ingredientCodes } = failure;
  if (ingredientCodes.length === 0) {
    return `${rule} pada rencana keseluruhan`;
  }
  const listed = ingredientCodes.slice(0, LISTED_CODES_LIMIT).join(', ');
  const rest = ingredientCodes.length - LISTED_CODES_LIMIT;
  const more = rest > 0 ? `, dan ${String(rest)} lainnya` : '';
  return `${rule} di ${String(ingredientCodes.length)} bahan: ${listed}${more}`;
}
