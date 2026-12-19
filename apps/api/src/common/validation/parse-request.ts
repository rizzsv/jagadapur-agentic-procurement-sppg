import { BadRequestException } from '@nestjs/common';
import type { z } from 'zod';

/**
 * Validates a request body or query with a Zod schema from `packages/shared`
 * (BACKEND.md §2.3), or raises the 400 the error envelope expects.
 *
 * There is no global `ValidationPipe`: Nest's pipe is built on class-validator,
 * and registering it without that package leaves the process alive and never
 * listening (see `main.ts`). Until a Zod pipe exists, a controller validates by
 * calling this, which keeps the failure a `VALIDATION_ERROR` with a readable
 * message rather than a 500.
 *
 * The message names the fields, never their values: an invalid value can be a
 * secret someone pasted into the wrong field (SECURITY.md §3.7).
 */
export function parseRequest<TSchema extends z.ZodType>(
  schema: TSchema,
  input: unknown,
): z.output<TSchema> {
  const parsed = schema.safeParse(input);
  if (parsed.success) {
    return parsed.data;
  }

  const problems = parsed.error.issues
    .map((issue) => `${issue.path.join('.') || '(akar)'}: ${issue.message}`)
    .join('; ');
  throw new BadRequestException(`Permintaan tidak sah: ${problems}`);
}
