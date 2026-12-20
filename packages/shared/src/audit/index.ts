/**
 * The audit trail's shared vocabulary (T-34).
 *
 * Actions, the event view and the verification result live here because the
 * audit page (T-52) reads all three. Hashing itself stays in the API: it needs
 * node:crypto, and the browser only ever displays a hash.
 */

export * from './action.js';
export * from './audit-event.js';
