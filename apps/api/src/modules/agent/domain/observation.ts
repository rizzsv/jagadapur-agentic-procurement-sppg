/**
 * What the orchestrator sends back to the model after a tool ran
 * (AI_AGENT.md §2, §7).
 *
 * Three shapes and no more: the tool's own summary, a structured error the
 * model is expected to correct, and a refusal the model is expected to accept.
 * All three are data in a `functionResponse` part, never a new instruction —
 * an observation phrased as "you must now do X" is a prompt the model can be
 * talked out of by the next supplier note.
 *
 * Pure module.
 */

import type { ToolName } from '@dapurjaga/shared';

import type { LlmContent } from './llm-port.js';

export interface ToolObservation {
  ok: boolean;
  /** The tool's summary, or the error, as the model will see it. */
  payload: Record<string, unknown>;
}

export function successObservation(data: unknown): ToolObservation {
  return { ok: true, payload: { ok: true, hasil: data } };
}

/**
 * A tool that refused its arguments.
 *
 * The code and message go back verbatim: the model corrects an argument it can
 * see named, and rewrites the whole call blindly when all it gets is "error".
 */
export function errorObservation(code: string, message: string): ToolObservation {
  return { ok: false, payload: { ok: false, kode: code, pesan: message } };
}

/** A tool the current phase does not declare (AI_AGENT.md §3). */
export function notAllowedObservation(toolName: ToolName, phase: string): ToolObservation {
  return errorObservation(
    'TOOL_NOT_ALLOWED',
    `Tool ${toolName} tidak tersedia di fase ${phase}. Pakai salah satu tool yang dideklarasikan di giliran ini.`,
  );
}

/** A tool that has already failed its retry budget for this step. */
export function retryExhaustedObservation(toolName: ToolName, attempts: number): ToolObservation {
  return errorObservation(
    'TOOL_RETRY_EXHAUSTED',
    `Tool ${toolName} sudah gagal ${String(attempts)} kali berturut-turut dan tidak akan dijalankan lagi di run ini. Lanjutkan dengan langkah lain atau tutup dengan ringkasan.`,
  );
}

/**
 * The observation as a conversation turn.
 *
 * `role: 'user'` is what the Gemini API expects for a function response: the
 * tool result arrives as the user side of the exchange, which is also the
 * honest description of it — the orchestrator, not the model, is speaking.
 */
export function toFunctionResponseContent(
  toolName: ToolName,
  observation: ToolObservation,
): LlmContent {
  return {
    role: 'user',
    parts: [{ functionResponse: { name: toolName, response: observation.payload } }],
  };
}

/** A plain instruction from the orchestrator, such as the plan retry. */
export function toUserTextContent(text: string): LlmContent {
  return { role: 'user', parts: [{ text }] };
}

/**
 * What a resumed run is told about the gate it was waiting on (T-38 decision 6).
 *
 * A plain user turn, not a `functionResponse`: the decision did not come from a
 * tool the model called, it came from a person, hours later, through a
 * completely different request. Dressing it as a tool result would be the one
 * place in this loop where the model is told something untrue about where its
 * information came from.
 *
 * It states the outcome and stops. What the agent *does* about a rejection —
 * re-plan at most twice (US-2) — is T-40's, and an observation that told it to
 * re-plan would be this module deciding that on T-40's behalf.
 */
/**
 * The turn that asks for the plan.
 *
 * Here rather than in the orchestrator because the replay needs the identical
 * sentence: a resumed conversation that opens with different words than the
 * live one is a different conversation, and the model is being shown a history
 * it did not take part in (resume.ts).
 */
export function planRequestTurn(): LlmContent {
  return toUserTextContent('Susun rencana langkah untuk tujuan di atas sekarang.');
}

/**
 * The turn between an accepted plan and the first tool call.
 *
 * Without it the next request ends with the model's own plan text, and Gemini
 * answers `400`: a conversation that does not end with a user turn has nothing
 * in it to answer. This is the whole of the bug that made the first live run
 * fail after the plan succeeded (KAN-21).
 *
 * It is also the instruction that the acting phase has begun, which is worth a
 * sentence of its own: the plan turn had only the planning tools declared, and
 * this is the first turn that can call a real one.
 */
export function planAcceptedTurn(): LlmContent {
  return toUserTextContent(
    'Rencana diterima. Jalankan langkah pertama sekarang dengan memanggil tool yang sesuai.',
  );
}

/**
 * The answer given to a call the orchestrator did not run.
 *
 * Gemini may answer with several calls in one turn. The loop runs the first and
 * only the first — the phase check, the argument validation and the audit event
 * are written per call, and running a batch would mean deciding what happens
 * when the third of five is refused. But every call it leaves alone still needs
 * an answer, or the next request has a `functionCall` with no
 * `functionResponse` and the API refuses the lot.
 */
export function declinedObservation(toolName: ToolName): ToolObservation {
  return errorObservation(
    'CALL_DEFERRED',
    `Tool ${toolName} belum dijalankan: panggil satu tool per giliran, lalu tunggu hasilnya.`,
  );
}

export function approvalDecisionObservation(decision: {
  gate: string;
  approvalId: string;
  approved: boolean;
  reason: string | null;
}): LlmContent {
  const head = decision.approved
    ? `${decision.gate} disetujui, approvalId ${decision.approvalId}.`
    : `${decision.gate} ditolak, alasan: ${decision.reason ?? 'tidak disebutkan'}.`;
  return toUserTextContent(head);
}
