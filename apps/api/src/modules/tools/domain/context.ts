/**
 * What a tool knows about the run it is serving (AI_AGENT.md §4).
 *
 * None of this is a tool argument. The model asks for a menu, not for "the menu
 * of SPPG X": the kitchen, the period, the clock and the rule version come from
 * the run, so no prompt — and no supplier note inside one — can widen what a
 * tool reads beyond the run it belongs to.
 *
 * `asOf` is the day the run is working on. Passing it rather than reading
 * `Date.now()` is what makes a replayed run (AI_AGENT.md §8) produce the same
 * answers, and what lets `DEMO_AS_OF` fix the demo's day (KAN-45).
 */
export interface ToolContext {
  sppgId: string;
  periodId: string;
  asOf: Date;
  /**
   * The real moment the run started, for the audit trail. Absent when it is
   * the same as `asOf`; read it through `recordedAtOf`.
   */
  recordedAt?: Date;
  /** The RuleConfig version the run locked onto at its start (ADR-008). */
  ruleConfigVersion: number;
  /**
   * The agent run a tool call belongs to, or null when a human or a script
   * called it.
   *
   * Carried so the writes a tool makes can name the run that caused them in the
   * audit trail (T-34), which is what `GET /agent-runs/:id/audit` reads. Not an
   * argument, like everything else here: a model that could name a run id could
   * attribute its own writes to someone else's run.
   */
  runId: string | null;
  /**
   * The open transaction a gated external tool must write inside, or null.
   *
   * Carried on the context rather than passed as a fourth argument, because
   * every handler already receives the context and only the gated ones look at
   * it. `unknown` on purpose: this module is pure and may not name a Prisma
   * type (ARCHITECTURE.md §3). `requireToolTransaction()` in the layer above
   * narrows it, and refuses when it is absent — a gated tool that wrote outside
   * the gate's transaction would be a tool whose approval could be marked
   * `CONSUMED` while its own write rolled back (T-38 decision 8).
   */
  tx?: unknown;
}

/** When an audit event says this run's work happened: never a demo date. */
export function recordedAtOf(ctx: ToolContext): Date {
  return ctx.recordedAt ?? ctx.asOf;
}
