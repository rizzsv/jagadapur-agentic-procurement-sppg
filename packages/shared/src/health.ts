/**
 * Health contract. The web app validates the response with this schema before
 * rendering it (FRONTEND.md §3.2), so a shape change cannot reach the UI
 * unnoticed.
 */

import { z } from 'zod';

export const HealthStatusSchema = z.enum(['ok', 'degraded']);
export type HealthStatus = z.infer<typeof HealthStatusSchema>;

export const DependencyStatusSchema = z.enum(['up', 'down']);
export type DependencyStatus = z.infer<typeof DependencyStatusSchema>;

export const HealthResponseSchema = z.object({
  status: HealthStatusSchema,
  /** Commit SHA the running image was built from (INFRA.md §7). */
  version: z.string().min(1),
  uptimeSeconds: z.number().int().nonnegative(),
  checkedAt: z.iso.datetime(),
  dependencies: z.object({
    database: z.object({
      status: DependencyStatusSchema,
      latencyMs: z.number().int().nonnegative().nullable(),
    }),
  }),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const ErrorEnvelopeSchema = z.object({
  error: z.object({
    code: z.string().min(1),
    message: z.string().min(1),
    details: z.record(z.string(), z.unknown()).optional(),
    traceId: z.string().min(1),
  }),
});
export type ErrorEnvelope = z.infer<typeof ErrorEnvelopeSchema>;
