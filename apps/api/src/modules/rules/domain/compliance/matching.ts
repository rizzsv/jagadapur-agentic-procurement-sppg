/**
 * Matching a commodity against a list of labels from `RuleConfig` (R4, R9).
 *
 * The lists are prose written by a human — "Minyakita", "LPG 3 kg", "beras
 * SPHP" — and what they have to match is both a commodity code
 * (`MINYAKITA-1L`) and whatever a supplier called its listing ("MinyaKita 1L",
 * "minyak goreng minyakita"). A prohibited item that arrives spelled
 * differently is the exact case R4 exists for, so an equality test on the whole
 * text would be a rule that only catches the careless.
 *
 * **Whole words, not substrings.** Both texts are cut into words — lowercased,
 * every run of punctuation a boundary — and the label matches when its own
 * words, joined, are exactly a run of the candidate's words, also joined:
 *
 *  - `"Minyakita"` against `"MinyaKita 1L"` → words `[minyakita, 1l]`, and the
 *    run `minyakita` is the label. Matches.
 *  - `"Minyakita"` against `"minyak goreng minyakita"` → the last word is the
 *    label. Matches.
 *  - `"LPG 3 kg"` against `"LPG-3KG"` → words `[lpg, 3kg]`; the run
 *    `lpg` + `3kg` joins to `lpg3kg`, which is the label's own words joined.
 *    Matches, although neither text splits the same way.
 *  - `"ayam"` against `"BAYAM"` → one word, `bayam`, and it is not `ayam`.
 *    **No match**, which is the point of this file.
 *
 * That last case was a live bug: R9 read spinach as a portal-mandated commodity
 * because "bayam" contains "ayam", and the allocation solver (T-31) threw away
 * every direct offer of spinach as a result. Joining a run of words keeps the
 * two cases the old compact form existed for — a label that splits differently
 * from the listing, in either direction — without letting one word hide inside
 * another.
 *
 * Still deliberately generous about *where* in a listing name the label sits:
 * R4 would rather stop a legitimate commodity and be overridden by a human than
 * let a prohibited one through, and R4 has no override. What it is no longer
 * generous about is what counts as the label at all.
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

/** The words of a text, in order. */
function wordsOf(spaced: string): string[] {
  return spaced.split(' ').filter((word) => word !== '');
}

/**
 * Whether some run of consecutive words, joined, is exactly `needle`.
 *
 * Joined rather than compared word by word so that `"LPG 3 kg"` still matches
 * `"LPG-3KG"`: the two texts disagree about where one word ends, and neither
 * spelling is wrong. The run has to start and end on a word boundary, which is
 * what stops `"ayam"` from being found inside `"bayam"`.
 *
 * The growing run is abandoned as soon as it is at least as long as the needle
 * and still not equal to it, so this stays linear in practice for the listing
 * names a supplier actually writes.
 */
function hasJoinedRun(words: readonly string[], needle: string): boolean {
  for (let start = 0; start < words.length; start += 1) {
    let run = '';
    for (let end = start; end < words.length; end += 1) {
      run += words[end] ?? '';
      if (run === needle) {
        return true;
      }
      if (run.length >= needle.length) {
        break;
      }
    }
  }
  return false;
}

/**
 * Whether any of `candidates` carries `label` as whole words.
 *
 * An empty label matches nothing: a blank entry in `RuleConfig` must not
 * prohibit every commodity. (`RuleParamsSchema` already refuses blanks; this
 * keeps the function honest on its own.)
 */
export function labelMatchesAny(label: string, candidates: readonly (string | null)[]): boolean {
  const needle = normalizeLabel(label);
  if (needle.compact === '') {
    return false;
  }
  return candidates.some((candidate) => {
    if (candidate === null || candidate === '') {
      return false;
    }
    return hasJoinedRun(wordsOf(normalizeLabel(candidate).spaced), needle.compact);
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
