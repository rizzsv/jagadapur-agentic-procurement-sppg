import type { AgentPhase, ToolName, ToolSchemaDefinition } from '@dapurjaga/shared';
import type { z } from 'zod';

import type { ToolContext } from './domain/context.js';
import { ToolError, type ToolErrorCode } from './domain/errors.js';

/**
 * The registry the executor looks a tool up in (BACKEND.md §5, step 1).
 *
 * An entry carries what running a tool needs: its class, the phases it may be
 * declared in, the schema its arguments are checked against, and the handler.
 * T-27 fills it with the seven read tools; T-32 reads `phases` to decide what
 * is declared to the model and T-38 reads `toolClass` to decide what needs a
 * gate. Neither check happens here — but the data they need is already in
 * place, so neither has to touch the handlers.
 */

/** Read tools touch no gate and write nothing (AI_AGENT.md §3). */
export type ToolClass = 'read';

/** What a handler returns: a result, or a failure the model can read. */
export type ReadToolOutcome =
  | { ok: true; tool: ToolName; data: unknown }
  | {
      ok: false;
      tool: string;
      error: { code: ToolErrorCode; message: string; details?: Readonly<Record<string, string>> };
    };

export interface ReadToolRegistryEntry {
  name: ToolName;
  toolClass: ToolClass;
  /** Phases this tool may be declared in (AI_AGENT.md §3). */
  phases: readonly AgentPhase[];
  argsSchema: z.ZodType;
  /**
   * Validates the raw arguments, then runs. Validation lives inside the handler
   * so every caller gets it: an executor that forgot to validate would hand the
   * model's guesses straight to a query.
   */
  handler: (rawArgs: unknown, ctx: ToolContext) => Promise<ReadToolOutcome>;
}

export function toolFailure(tool: string, error: ToolError): ReadToolOutcome {
  return {
    ok: false,
    tool,
    error: {
      code: error.code,
      message: error.message,
      ...(error.details === undefined ? {} : { details: error.details }),
    },
  };
}

/**
 * Builds one entry, keeping the handler's argument type tied to its schema.
 *
 * The generic is the point: inside, `handler` receives exactly what the schema
 * parses to, while the entry the registry stores is uniform. Without it every
 * handler would start with a cast, and a schema change would type-check against
 * the wrong handler.
 */
export function defineReadTool<TSchema extends z.ZodType>(
  definition: ToolSchemaDefinition<TSchema>,
  phases: readonly AgentPhase[],
  handler: (args: z.output<TSchema>, ctx: ToolContext) => Promise<unknown>,
): ReadToolRegistryEntry {
  return {
    name: definition.name,
    toolClass: 'read',
    phases,
    argsSchema: definition.argsSchema,
    handler: async (rawArgs, ctx): Promise<ReadToolOutcome> => {
      const parsed = definition.argsSchema.safeParse(rawArgs ?? {});
      if (!parsed.success) {
        const problems = parsed.error.issues
          .map((issue) => `${issue.path.join('.') || '(akar)'}: ${issue.message}`)
          .join('; ');
        return toolFailure(
          definition.name,
          new ToolError(
            'INVALID_ARGUMENTS',
            `Argumen untuk ${definition.name} tidak sah: ${problems}`,
          ),
        );
      }

      try {
        return { ok: true, tool: definition.name, data: await handler(parsed.data, ctx) };
      } catch (error) {
        if (error instanceof ToolError) {
          return toolFailure(definition.name, error);
        }
        // Anything else is a bug or an outage, not something the model can act
        // on: let it reach the filter, the log and the traceId.
        throw error;
      }
    },
  };
}
