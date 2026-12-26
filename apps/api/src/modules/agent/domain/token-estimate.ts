/**
 * Roughly how many tokens a request costs, without a tokenizer (KAN-43).
 *
 * Every turn resends the whole conversation, so the free tier's per-minute
 * input quota is spent by the history and not by the answers. Four characters
 * to a token is crude, and good enough for what it guards: a tool result that
 * grows back into the history is off by thousands, not by ten percent.
 *
 * Pure module.
 */

import type { LlmTurnRequest } from './llm-port.js';

const CHARACTERS_PER_TOKEN = 4;

/** The most one turn of the golden run may cost (KAN-43 decision 2, KAN-24). */
export const MAX_ESTIMATED_TURN_TOKENS = 16_000;

export function estimateRequestTokens(
  request: Pick<LlmTurnRequest, 'systemInstruction' | 'contents' | 'tools'>,
): number {
  const characters =
    request.systemInstruction.length +
    JSON.stringify(request.contents).length +
    JSON.stringify(request.tools).length;
  return Math.ceil(characters / CHARACTERS_PER_TOKEN);
}
