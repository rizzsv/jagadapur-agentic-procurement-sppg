/**
 * The shape Gemini requires of a conversation, checked before it is sent
 * (T-32 follow-up, AI_AGENT.md §6).
 *
 * The live run died on this and the whole test suite stayed green: the plan
 * turn succeeded, the first working turn came back `400`, and `ScriptedLlm`
 * had been answering illegal requests cheerfully for weeks because nothing
 * checked them. A model stub that accepts what the real API rejects is a stub
 * that certifies bugs.
 *
 * So the rules live here, in one pure function, and both sides use it: the
 * stub refuses an illegal request so a test fails where the bug is, and the
 * adapter refuses one before it reaches the network so a run fails with a
 * sentence instead of a `400`.
 *
 * The four rules are the API's, not ours:
 *
 *  1. The first turn is the user's. The conversation is something the user
 *     started.
 *  2. The last turn is the user's, and carries something to answer — text or a
 *     `functionResponse`. A request whose last word is the model's is a request
 *     with no question in it.
 *  3. Every `functionCall` the model made is answered by a `functionResponse`
 *     with the same name. The API pairs them, and an unanswered call is a
 *     conversation that contradicts itself.
 *  4. No turn has empty `parts`. An empty turn is nothing to send.
 *
 * Pure module (ARCHITECTURE.md §3): no clock, no I/O, no SDK.
 */

import type { LlmContent } from './llm-port.js';

/** The rules, named so a violation can be asserted on rather than matched. */
export type TurnSequenceRule =
  | 'EMPTY_CONVERSATION'
  | 'FIRST_TURN_NOT_USER'
  | 'LAST_TURN_NOT_USER'
  | 'LAST_TURN_EMPTY'
  | 'UNANSWERED_FUNCTION_CALL'
  | 'EMPTY_PARTS';

export interface TurnSequenceViolation {
  rule: TurnSequenceRule;
  /** Which turn broke it, or null when the whole conversation did. */
  index: number | null;
  /** One sentence, in Indonesian, naming what is wrong and where. */
  message: string;
}

/** What a part turns out to be, once read. */
interface ReadPart {
  text: string | null;
  functionCallName: string | null;
  functionResponseName: string | null;
  /** Whether the part carries anything at all. */
  empty: boolean;
}

function readPart(part: unknown): ReadPart {
  if (typeof part !== 'object' || part === null) {
    return { text: null, functionCallName: null, functionResponseName: null, empty: true };
  }
  const shape = part as {
    text?: unknown;
    functionCall?: { name?: unknown } | null;
    functionResponse?: { name?: unknown } | null;
  };
  const text = typeof shape.text === 'string' ? shape.text : null;
  const functionCallName =
    typeof shape.functionCall?.name === 'string' ? shape.functionCall.name : null;
  const functionResponseName =
    typeof shape.functionResponse?.name === 'string' ? shape.functionResponse.name : null;

  return {
    text,
    functionCallName,
    functionResponseName,
    // A part with no keys at all is empty. A thought part — `thoughtSignature`
    // and nothing else — is *not*: it carries the signature the API needs back
    // and must survive untouched (AI_AGENT.md §6).
    empty: Object.keys(shape).length === 0,
  };
}

/** The tools a turn called, in order, whether or not anybody declared them. */
export function functionCallNames(turn: LlmContent): string[] {
  return turn.parts.flatMap((part) => readPart(part).functionCallName ?? []);
}

/**
 * Every call in a turn except the one that was run.
 *
 * Read off the turn itself rather than off the parsed calls, because a name
 * that is no tool of ours is dropped from those and still needs an answer.
 */
export function unrunCallNames(turn: LlmContent, ran: string): string[] {
  const names = functionCallNames(turn);
  const at = names.indexOf(ran);
  return names.filter((_name, index) => index !== at);
}

/** Whether a turn has nothing in it, which the API refuses to be sent (rule 4). */
export function isEmptyTurn(turn: LlmContent): boolean {
  return turn.parts.every((part) => readPart(part).empty);
}

/** Whether a turn says something the model can answer. */
function carriesAnswerable(turn: LlmContent): boolean {
  return turn.parts.some((part) => {
    const read = readPart(part);
    return (read.text !== null && read.text.trim() !== '') || read.functionResponseName !== null;
  });
}

/**
 * Every rule this conversation breaks, in order, or an empty list.
 *
 * A list rather than the first failure: the point of running this over the
 * golden run was to find out *how many* places were wrong, and a function that
 * stopped at the first would have hidden the replay bug behind the live one.
 */
export function findTurnSequenceViolations(
  contents: readonly LlmContent[],
): TurnSequenceViolation[] {
  const violations: TurnSequenceViolation[] = [];

  if (contents.length === 0) {
    return [
      {
        rule: 'EMPTY_CONVERSATION',
        index: null,
        message: 'Percakapan kosong: tidak ada yang bisa dikirim ke model.',
      },
    ];
  }

  const first = contents[0];
  if (first !== undefined && first.role !== 'user') {
    violations.push({
      rule: 'FIRST_TURN_NOT_USER',
      index: 0,
      message: `Giliran pertama berperan "${first.role}"; percakapan harus dimulai oleh user.`,
    });
  }

  for (const [index, turn] of contents.entries()) {
    if (isEmptyTurn(turn)) {
      violations.push({
        rule: 'EMPTY_PARTS',
        index,
        message: `Giliran ke-${String(index)} (${turn.role}) tidak punya isi apa pun.`,
      });
    }
  }

  violations.push(...findUnansweredCalls(contents));

  const lastIndex = contents.length - 1;
  const last = contents[lastIndex];
  if (last !== undefined && last.role !== 'user') {
    violations.push({
      rule: 'LAST_TURN_NOT_USER',
      index: lastIndex,
      message: `Giliran terakhir berperan "${last.role}"; Gemini menolak permintaan yang tidak diakhiri giliran user.`,
    });
  } else if (last !== undefined && !carriesAnswerable(last)) {
    violations.push({
      rule: 'LAST_TURN_EMPTY',
      index: lastIndex,
      message: `Giliran user terakhir tidak memuat teks maupun functionResponse, jadi tidak ada yang diminta ke model.`,
    });
  }

  return violations;
}

/**
 * Calls the model made that nobody answered.
 *
 * Answers are looked for in the whole remainder of the conversation rather than
 * only in the turn straight after, because the orchestrator may put a plain
 * user turn between a call and its answer, and because one user turn can answer
 * several calls at once. What matters to the API is that the pair exists, in
 * that order.
 */
function findUnansweredCalls(contents: readonly LlmContent[]): TurnSequenceViolation[] {
  const violations: TurnSequenceViolation[] = [];

  for (const [index, turn] of contents.entries()) {
    if (turn.role !== 'model') {
      continue;
    }
    const called = turn.parts
      .map((part) => readPart(part).functionCallName)
      .filter((name): name is string => name !== null);
    if (called.length === 0) {
      continue;
    }

    const answered = new Set(
      contents
        .slice(index + 1)
        .flatMap((later) => later.parts)
        .map((part) => readPart(part).functionResponseName)
        .filter((name): name is string => name !== null),
    );

    for (const name of called) {
      if (!answered.has(name)) {
        violations.push({
          rule: 'UNANSWERED_FUNCTION_CALL',
          index,
          message: `Giliran ke-${String(index)} memanggil ${name} tapi tidak ada functionResponse untuk ${name} sesudahnya.`,
        });
      }
    }
  }

  return violations;
}

/** The violations as one line, for an error message or a log. */
export function describeTurnSequenceViolations(
  violations: readonly TurnSequenceViolation[],
): string {
  return violations.map((violation) => `${violation.rule}: ${violation.message}`).join('; ');
}
