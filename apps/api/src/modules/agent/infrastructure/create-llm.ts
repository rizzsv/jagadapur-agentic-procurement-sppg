import type { ConfigService } from '../../../config/config.service.js';
import type { LlmPort } from '../domain/llm-port.js';

import { GeminiLlmAdapter } from './gemini-llm.adapter.js';
import { RecordedLlm, type RecordingSource } from './recorded-llm.js';
import { RuleBasedPlanner } from './rule-based-planner.js';

/**
 * Who answers for the model, by `AGENT_MODE` (AI_AGENT.md §8).
 *
 * One is built and the others are not: outside `live` there is no Gemini
 * adapter in the process at all, so a demo without a key cannot reach a paid
 * API by any path.
 */
export function createLlm(config: ConfigService, recordings: RecordingSource): LlmPort {
  const { AGENT_MODE, REPLAY_SOURCE_RUN_ID } = config.env;
  switch (AGENT_MODE) {
    case 'live':
      return new GeminiLlmAdapter(config);
    case 'manual':
      return new RuleBasedPlanner();
    case 'replay':
      return new RecordedLlm(recordings, REPLAY_SOURCE_RUN_ID);
  }
}
