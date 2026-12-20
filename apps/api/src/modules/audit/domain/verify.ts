import { GENESIS_HASH, recomputeHash } from './hash.js';
import type { AuditChainLink } from './event.js';

/**
 * Recomputing one kitchen's chain from the beginning (T-34 decision 9).
 *
 * This is the demo the judges get to run: edit a row in the database and the
 * answer turns red at the row that was edited. So the result names a sequence
 * number and a reason rather than only saying no — "event 7 was altered" is
 * something a jury can check against the row they just changed, and "invalid"
 * is not.
 *
 * Three ways a trail can be wrong, checked in the order they would appear:
 *
 *  - **A gap.** Sequence numbers are 1..N with nothing missing, so a deleted
 *    event is found by counting even before a hash is computed.
 *  - **A broken link.** Each event names its predecessor's hash, so two events
 *    cannot be reordered and one cannot be spliced out of the middle.
 *  - **An altered row.** The stored hash no longer matches the row's own
 *    fields.
 *
 * Pure, and given every event in order: a verifier that queried would be a
 * verifier whose answer depends on when it ran.
 */

export interface ChainVerification {
  valid: boolean;
  eventCount: number;
  lastSeq: number;
  lastHash: string;
  brokenAtSeq: number | null;
  reason: string | null;
}

export function verifyChain(events: readonly AuditChainLink[]): ChainVerification {
  let prevHash = GENESIS_HASH;

  for (const [index, event] of events.entries()) {
    const expectedSeq = index + 1;
    const failure = inspect(event, expectedSeq, prevHash);
    if (failure !== null) {
      return {
        valid: false,
        eventCount: events.length,
        lastSeq: expectedSeq - 1,
        lastHash: prevHash,
        brokenAtSeq: failure.seq,
        reason: failure.reason,
      };
    }
    prevHash = event.hash;
  }

  return {
    valid: true,
    eventCount: events.length,
    lastSeq: events.length,
    lastHash: prevHash,
    brokenAtSeq: null,
    reason: null,
  };
}

interface ChainFailure {
  seq: number;
  reason: string;
}

/** What is wrong with this event, or null when nothing is. */
function inspect(
  event: AuditChainLink,
  expectedSeq: number,
  prevHash: string,
): ChainFailure | null {
  if (event.seq !== expectedSeq) {
    return {
      seq: expectedSeq,
      reason: `Nomor urut melompat: seharusnya ${String(expectedSeq)}, yang tersimpan ${String(event.seq)}. Ada event yang dihapus atau ditukar.`,
    };
  }
  if (event.prevHash !== prevHash) {
    return {
      seq: event.seq,
      reason: `prevHash event ${String(event.seq)} tidak cocok dengan hash event sebelumnya. Rantai terputus.`,
    };
  }
  if (recomputeHash(event) !== event.hash) {
    return {
      seq: event.seq,
      reason: `Hash event ${String(event.seq)} tidak cocok dengan isinya. Baris ini sudah diubah.`,
    };
  }
  return null;
}
