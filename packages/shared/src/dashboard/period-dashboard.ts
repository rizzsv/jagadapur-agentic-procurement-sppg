/**
 * The period dashboard contract (T-36, BACKEND.md §4).
 *
 * One request answers the whole landing screen: what the kitchen is cooking
 * next, how much of the period's ingredient budget is spoken for, and what the
 * agent did last. Separate requests for those three would make the first paint
 * depend on three round trips and three loading states, and the figures would
 * be read at three different instants — which is how a dashboard ends up
 * showing a remaining balance that does not match its own committed total.
 *
 * Every rupiah figure is a decimal string, never a JSON number: rupiah are
 * bigint in this system (BACKEND.md §2.4) and `JSON.parse` would silently round
 * anything past 2^53. A budget of Rp276.000.000 survives that, but the rule has
 * to hold everywhere or it holds nowhere.
 */

import { z } from 'zod';

import { AgentRunStatusSchema, PeriodStatusSchema } from '../enums.js';

/** Rupiah as a decimal string, as every money field on the wire is. */
const RupiahStringSchema = z
  .string()
  .regex(/^\d+$/, 'Nominal rupiah harus string angka bulat tanpa desimal');

/**
 * The same, but allowing a leading minus.
 *
 * Only `remaining` uses it, and it exists rather than being clamped at zero
 * because a kitchen that has committed more than its budget is exactly the
 * thing the dashboard must not hide. Showing `0` there would be a number that
 * reassures while being wrong.
 */
const SignedRupiahStringSchema = z
  .string()
  .regex(/^-?\d+$/, 'Nominal rupiah harus string angka bulat, boleh diawali minus');

/** How many portions one budget group serves on one date (DATA.md §2). */
export const DashboardPortionGroupSchema = z.strictObject({
  groupCode: z.string().min(1),
  portions: z.int().nonnegative(),
  /** From `RuleConfig`, so the panel can show the arithmetic, not just a total. */
  budgetPerPortionRupiah: RupiahStringSchema,
});
export type DashboardPortionGroup = z.infer<typeof DashboardPortionGroupSchema>;

/**
 * The next service date, with its portion split.
 *
 * Null when the period has no service date left after `asOf`. That is a real
 * state — the last day of the period has been cooked — and the panel shows
 * "tidak ada lagi" rather than an empty row that looks like a loading failure.
 */
export const NextServiceDateSchema = z.strictObject({
  serviceDate: z.iso.date(),
  portionsTotal: z.int().nonnegative(),
  groups: z.array(DashboardPortionGroupSchema),
  /** Portions x budget per portion, summed over the groups, for that date. */
  budgetRupiah: RupiahStringSchema,
});
export type NextServiceDate = z.infer<typeof NextServiceDateSchema>;

/**
 * The money, all of it derived, none of it stored.
 *
 * `drafted` is reported beside `committed` rather than added into it, because
 * they are different promises: committed money has been through a human, and a
 * draft is the agent's proposal that nobody has approved. Subtracting drafts
 * from the remaining balance would show a kitchen as poorer than it is on the
 * strength of a suggestion.
 */
export const DashboardBudgetSchema = z.strictObject({
  /** Sum over all service dates of (group portions x budget per portion). */
  budgetTotalRupiah: RupiahStringSchema,
  /** Purchase orders past approval: approved, sent, received, invoiced, paid. */
  committedRupiah: RupiahStringSchema,
  /** Purchase orders still in DRAFT, shown separately and never subtracted. */
  draftedRupiah: RupiahStringSchema,
  /** `budgetTotal - committed`. May be negative, and is reported as such. */
  remainingRupiah: SignedRupiahStringSchema,
});
export type DashboardBudget = z.infer<typeof DashboardBudgetSchema>;

/** The run the panel links to, or null when the period has never had one. */
export const DashboardLastRunSchema = z.strictObject({
  runId: z.string().min(1),
  status: AgentRunStatusSchema,
  goal: z.string().min(1),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime().nullable(),
  /**
   * The verdict of that run's last `check_compliance`, when it ran one.
   *
   * Read from the audit trail rather than re-evaluated: what the panel should
   * show is the verdict that actually governed the run, not what the rules
   * would say if asked again now under a newer config.
   */
  complianceVerdict: z.string().min(1).nullable(),
});
export type DashboardLastRun = z.infer<typeof DashboardLastRunSchema>;

export const PeriodDashboardSchema = z.strictObject({
  periodId: z.string().min(1),
  sequence: z.int().positive(),
  status: PeriodStatusSchema,
  startDate: z.iso.date(),
  endDate: z.iso.date(),
  /**
   * The instant the figures describe.
   *
   * Sent back so the panel can say "per 20 Des 2026 14:00" instead of implying
   * the numbers are live. It is also how `DEMO_AS_OF` becomes visible: a judge
   * looking at a January 2027 menu can see which "today" produced it.
   */
  asOf: z.iso.datetime(),
  nextServiceDate: NextServiceDateSchema.nullable(),
  budget: DashboardBudgetSchema,
  lastRun: DashboardLastRunSchema.nullable(),
});
export type PeriodDashboard = z.infer<typeof PeriodDashboardSchema>;
