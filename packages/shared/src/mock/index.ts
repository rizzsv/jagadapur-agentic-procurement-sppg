/**
 * Contracts of the three mock services (T-28).
 *
 * They live in `shared` rather than in the API module for one reason: the port
 * a tool calls in process and the HTTP route a judge calls with curl must be
 * the same contract, and a shape defined inside the implementation would only
 * ever describe itself.
 */

export * from './common.js';
export * from './marketplace.js';
export * from './payment.js';
export * from './supplier-portal.js';
