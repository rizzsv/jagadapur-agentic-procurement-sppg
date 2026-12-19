/**
 * The rule engine's shared vocabulary (T-29).
 *
 * Results and verdicts live here because the engine, the `check_compliance`
 * tool and the G2 approval card all read the same shape. Rule *parameters*
 * stay in `apps/api/src/modules/rules/domain` — they are validated against a
 * database row and never leave the API.
 */

export * from './rule-result.js';
