/**
 * What the audit endpoints return (T-34 decision 9, BACKEND.md §4).
 *
 * Shared so the audit page (T-52) and the step panel (T-35) read the same
 * contract the API writes. Nothing here carries a hash's input — only the hash
 * itself — so a client can show that a chain holds without being handed the
 * data it covers.
 */

import { z } from 'zod';

import { AuditActionSchema, AuditActorTypeSchema } from './action.js';

/** The first event's `prevHash`: 64 zeroes, not an empty string. */
export const AUDIT_GENESIS_HASH = '0'.repeat(64);

export const Sha256HexSchema = z.string().regex(/^[0-9a-f]{64}$/);

export const AuditEventViewSchema = z.strictObject({
  seq: z.int().positive(),
  occurredAt: z.iso.datetime(),
  actorType: AuditActorTypeSchema,
  actorId: z.string().min(1).nullable(),
  actorRole: z.string().min(1).nullable(),
  action: AuditActionSchema,
  entityType: z.string().min(1),
  entityId: z.string().min(1),
  runId: z.string().min(1).nullable(),
  stepId: z.string().min(1).nullable(),
  beforeHash: Sha256HexSchema.nullable(),
  afterHash: Sha256HexSchema.nullable(),
  prevHash: Sha256HexSchema,
  hash: Sha256HexSchema,
  /** Summary fields only; see `AuditEvent.data` in DATA.md §1. */
  data: z.record(z.string(), z.unknown()).nullable(),
});
export type AuditEventView = z.infer<typeof AuditEventViewSchema>;

export const AuditEventListSchema = z.strictObject({
  runId: z.string().min(1),
  events: z.array(AuditEventViewSchema),
});
export type AuditEventList = z.infer<typeof AuditEventListSchema>;

/**
 * `GET /audit/verify`: the chain recomputed from the first event.
 *
 * `valid: false` always comes with `brokenAtSeq` and `reason`, which is what
 * makes the demo legible — "row 7 was edited", not "something is wrong".
 */
export const AuditVerificationSchema = z.strictObject({
  valid: z.boolean(),
  sppgId: z.string().min(1),
  eventCount: z.int().nonnegative(),
  lastSeq: z.int().nonnegative(),
  lastHash: z.string(),
  brokenAtSeq: z.int().positive().nullable(),
  reason: z.string().min(1).nullable(),
});
export type AuditVerification = z.infer<typeof AuditVerificationSchema>;
