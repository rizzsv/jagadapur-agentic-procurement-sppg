/**
 * The agent run's shared vocabulary (T-32, T-33).
 *
 * The plan, the stream events and the run's own API shapes live here because
 * the web panel reads all three. Prompts, the orchestrator's loop and anything
 * Gemini-shaped stay in `apps/api/src/modules/agent` — those are about running
 * an agent, not about describing one to a client.
 */

export * from './agent-run.js';
export * from './events.js';
export * from './golden-run-fixture.js';
export * from './plan.js';
