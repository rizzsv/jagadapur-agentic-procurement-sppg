/**
 * What a tool knows about the run it is serving (AI_AGENT.md §4).
 *
 * None of this is a tool argument. The model asks for a menu, not for "the menu
 * of SPPG X": the kitchen, the period, the clock and the rule version come from
 * the run, so no prompt — and no supplier note inside one — can widen what a
 * tool reads beyond the run it belongs to.
 *
 * `asOf` is the run's clock. Passing it rather than reading `Date.now()` is
 * what makes a replayed run (AI_AGENT.md §8) produce the same answers.
 */
export interface ToolContext {
  sppgId: string;
  periodId: string;
  asOf: Date;
  /** The RuleConfig version the run locked onto at its start (ADR-008). */
  ruleConfigVersion: number;
}
