/**
 * Matching a commodity against a list of labels from `RuleConfig` (R4, R9).
 *
 * The lists are prose written by a human — "Minyakita", "LPG 3 kg", "beras
 * SPHP" — and what they have to match is both a commodity code
 * (`MINYAKITA-1L`) and whatever a supplier called its listing ("MinyaKita 1L",
 * "minyak goreng minyakita"). A prohibited item that arrives spelled
 * differently is the exact case R4 exists for, so an equality test would be a
 * rule that only catches the careless.
 *
 * Two normal forms, both compared:
 *
 *  - **spaced** — lowercased, every non-alphanumeric run turned into one space.
 *    `"MinyaKita 1L"` becomes `"minyakita 1l"`, so `"minyakita"` is found.
 *  - **compact** — the same with the spaces removed. `"LPG-3KG"` becomes
 *    `"lpg3kg"`, which is how `"LPG 3 kg"` has to be matched; the spaced form
 *    alone would miss it.
 *
 * Substring rather than word equality, because the label is the distinctive
 * part of a longer listing name. That is deliberately generous: R4 would rather
 * stop a legitimate commodity and be overridden by a human than let a
 * prohibited one through, and R4 has no override.
 *
 * Pure module.
 */

/** Lowercase, punctuation to single spaces, trimmed. */
function toSpacedForm(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, ' ')
    .trim();
}

function toCompactForm(spaced: string): string {
  return spaced.replaceAll(' ', '');
}

/** The two normal forms of one text, computed once per subject. */
export interface NormalizedLabel {
  spaced: string;
  compact: string;
}

export function normalizeLabel(value: string): NormalizedLabel {
  const spaced = toSpacedForm(value);
  return { spaced, compact: toCompactForm(spaced) };
}

/**
 * Whether any of `candidates` contains `label`, in either normal form.
 * An empty label matches nothing: a blank entry in `RuleConfig` must not
 * prohibit every commodity. (`RuleParamsSchema` already refuses blanks; this
 * keeps the function honest on its own.)
 */
export function labelMatchesAny(
  label: string,
  candidates: readonly (string | null)[],
): boolean {
  const needle = normalizeLabel(label);
  if (needle.spaced === '') {
    return false;
  }
  return candidates.some((candidate) => {
    if (candidate === null || candidate === '') {
      return false;
    }
    const haystack = normalizeLabel(candidate);
    return haystack.spaced.includes(needle.spaced) || haystack.compact.includes(needle.compact);
  });
}

/**
 * The first label in `labels` that matches one of `candidates`, or null.
 *
 * Returns the label rather than a boolean so the finding can say *which* entry
 * matched: "Minyakita" is the fact a human needs on the G2 card, and
 * recomputing it in the caller would be the same loop written twice.
 */
export function findMatchingLabel(
  labels: readonly string[],
  candidates: readonly (string | null)[],
): string | null {
  return labels.find((label) => labelMatchesAny(label, candidates)) ?? null;
}
