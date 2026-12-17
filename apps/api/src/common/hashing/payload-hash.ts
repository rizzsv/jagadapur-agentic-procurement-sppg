import { createHash } from 'node:crypto';

import { canonicalJson, type CanonicalValue } from '@dapurjaga/shared';

/**
 * Approval payload hashing (ADR-003).
 *
 * `payloadHash = sha256(canonicalJson(payload))`. The approval card shows this
 * hash, the client sends it back with the decision, and the tool executor
 * recomputes it against the payload as it stands at execution time. Any change
 * between approval and execution produces a different hash and the action is
 * refused (BACKEND.md §5.3).
 *
 * Lives in the API rather than packages/shared because node:crypto is not
 * available in the browser, and the browser only ever displays a hash.
 */
export function hashPayload(payload: CanonicalValue): string {
  return createHash('sha256').update(canonicalJson(payload), 'utf8').digest('hex');
}

/**
 * Compares two hashes in constant time, so a mismatch cannot be probed one
 * character at a time. Lengths are compared first because timingSafeEqual
 * throws on differing lengths.
 */
export function hashesMatch(left: string, right: string): boolean {
  if (left.length !== right.length) {
    return false;
  }
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

/** Idempotency key for an external action: one approval authorises one tool. */
export function buildIdempotencyKey(approvalId: string, toolName: string): string {
  return `${approvalId}:${toolName}`;
}
