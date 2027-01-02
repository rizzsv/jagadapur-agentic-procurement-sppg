/**
 * Outside text as a tool result carries it: wrapped, next to who it came from.
 *
 * Pure module: Zod only.
 */

import { z } from 'zod';

import { readWrapped } from './wrap.js';

export const OutsideTextSchema = z.strictObject({
  /** Our own name for the source: a supplier code, a bill, a delivery. */
  source: z.string().min(1),
  /** Made by `wrapUntrusted`, and refused when it was not. */
  text: z.string().refine((text) => readWrapped(text) !== null, {
    error: 'Teks dari luar harus dibungkus wrapUntrusted',
  }),
});
export type OutsideText = z.infer<typeof OutsideTextSchema>;
