import { createHash } from 'node:crypto';

import { AUDIT_GENESIS_HASH, canonicalJson, type CanonicalValue } from '@dapurjaga/shared';

import { toSignedFields, type AuditChainLink, type SignedAuditFields } from './event.js';

/**
 * The chain hash (T-34 decision 3, ADR-003).
 *
 * `hash = sha256(prevHash + "\n" + canonicalJson(signed fields))`.
 *
 * Two properties are what the whole trail rests on, and both come from the
 * separator and the predecessor rather than from sha256 itself:
 *
 *  - **Editing one row breaks it.** The hash covers the row's own fields, so a
 *    changed status or a changed count no longer matches the stored digest.
 *  - **Moving or removing a row breaks it.** The hash covers the predecessor's
 *    hash and the sequence number, so two events cannot be swapped and a
 *    deleted one leaves a gap its successor's `prevHash` still points at.
 *
 * The newline is not decoration: without a separator, `prevHash` and the JSON
 * would be one unbroken string, and two different (prevHash, payload) pairs
 * could in principle meet at the same bytes. A character that cannot appear in
 * a hex digest or in whitespace-free canonical JSON makes the split unambiguous.
 *
 * `canonicalJson` is the repository's single canonical form (ADR-003), the same
 * one approval hashing uses, so a field written here and a field approved in
 * T-38 are serialised by one implementation rather than two that agree today.
 *
 * Pure, by the rules of a `domain` folder: no clock, no database, no Nest. That
 * is also why the sha256 call is here rather than reused from
 * `common/hashing/payload-hash.ts` — domain may not import from the layers
 * above it, and the formula is a different one anyway (a chain link, not a
 * payload digest).
 */

/** The first event's predecessor: 64 zeroes, never an empty string. */
export const GENESIS_HASH = AUDIT_GENESIS_HASH;

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** sha256 of a value's canonical JSON: an entity's `beforeHash`/`afterHash`. */
export function hashEntity(entity: CanonicalValue): string {
  return sha256Hex(canonicalJson(entity));
}

/** The digest of one link, given its predecessor's. */
export function hashChainLink(prevHash: string, signed: SignedAuditFields): string {
  return sha256Hex(`${prevHash}\n${canonicalJson({ ...signed })}`);
}

/** The digest an event stored in the trail should have. */
export function recomputeHash(event: AuditChainLink): string {
  return hashChainLink(event.prevHash, toSignedFields(event));
}

/**
 * The Postgres advisory-lock key for one kitchen's chain (decision 4).
 *
 * `pg_advisory_xact_lock` takes a signed 64-bit integer and a kitchen's id is a
 * cuid, so the id is hashed and the top 60 bits are taken: always positive,
 * always the same number for the same kitchen, and distinct enough across the
 * handful of kitchens one deployment holds. A collision would only mean two
 * kitchens serialise against each other, which is slower and never wrong.
 */
export function sppgLockKey(sppgId: string): bigint {
  return BigInt(`0x${sha256Hex(sppgId).slice(0, 15)}`);
}
