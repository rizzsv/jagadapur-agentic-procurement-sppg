/**
 * Keeps a tool call on the days its run is about (KAN-24).
 *
 * The live run of 26 December did one day right, then called
 * `allocate_suppliers` without a date. An empty date means the whole period to
 * a tool, so one day became ten. The days are the run's to decide: a date the
 * model left out is filled in here, and one outside the run is refused rather
 * than replaced, so the model is never told about a call it did not make.
 *
 * Pure module: no clock, no I/O.
 */

import { ServiceDateSchema, type ToolName } from '@dapurjaga/shared';

export type ScopedArgs =
  | { ok: true; args: unknown }
  /** The dates the model sent that are not the run's. */
  | { ok: false; outside: readonly string[] };

/** What each dated tool gets for the arguments the model left empty. */
const DATE_DEFAULTS: Partial<
  Record<ToolName, (days: readonly string[]) => Record<string, unknown>>
> = {
  get_menu_plan: (days) => ({ startDate: days[0], endDate: days.at(-1) }),
  compute_requirements: (days) => ({ serviceDates: days }),
  allocate_suppliers: (days) => ({ serviceDates: days }),
  // A price has one date. With several days in the run none of them is the
  // obvious one, so the tool keeps its own default.
  get_reference_price: (days) => ({ date: days.length === 1 ? days[0] : undefined }),
};

/**
 * The arguments to run and to record, or the dates that are out of bounds.
 *
 * A run without dates, or with dates nobody could read for certain, passes
 * everything through. So does a value that is not a date at all: the tool's own
 * validation says what is wrong with it.
 */
export function scopeArgsToRun(
  toolName: ToolName,
  args: unknown,
  runDates: readonly string[] | null,
): ScopedArgs {
  const defaultsFor = DATE_DEFAULTS[toolName];
  const sent = args ?? {};
  if (
    defaultsFor === undefined ||
    runDates === null ||
    runDates.length === 0 ||
    typeof sent !== 'object' ||
    Array.isArray(sent)
  ) {
    return { ok: true, args };
  }

  const days = [...new Set(runDates)].sort();
  const scoped: Record<string, unknown> = { ...sent };
  const named: unknown[] = [];
  for (const [name, value] of Object.entries(defaultsFor(days))) {
    if (!isEmpty(scoped[name])) {
      named.push(scoped[name]);
    } else if (value !== undefined) {
      scoped[name] = value;
    }
  }

  const dates = ServiceDateSchema.array().safeParse(named.flat());
  const outside = dates.success ? dates.data.filter((date) => !days.includes(date)) : [];
  return outside.length > 0 ? { ok: false, outside } : { ok: true, args: scoped };
}

function isEmpty(value: unknown): boolean {
  return value === undefined || value === null || (Array.isArray(value) && value.length === 0);
}
