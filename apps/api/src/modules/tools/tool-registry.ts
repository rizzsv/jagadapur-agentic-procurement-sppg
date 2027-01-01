import type { AgentPhase, ToolName, ToolSchemaDefinition } from '@dapurjaga/shared';
import type { z } from 'zod';

import { PeriodLockedError } from '../../common/period/period-lock.js';

import type { ToolContext } from './domain/context.js';
import { ToolError, type ToolErrorCode } from './domain/errors.js';

/**
 * The registry the executor looks a tool up in (BACKEND.md §5, step 1).
 *
 * An entry carries what running a tool needs: its class, the phases it may be
 * declared in, the schema its arguments are checked against, and the handler.
 * T-27 filled it with the seven read tools and T-28 adds `request_quotes`;
 * T-32 reads `phases` to decide what is declared to the model and T-38 reads
 * `toolClass` to decide what needs a gate. Neither check happens here — but the
 * data they need is already in place, so neither has to touch the handlers.
 */

/**
 * What kind of thing a tool is, which is what decides whether it needs a gate
 * (AI_AGENT.md §3).
 *
 *  - `read` touches no gate and writes nothing.
 *  - `external_nonbinding` leaves the process but commits nobody to anything,
 *    so it opens no gate either. `request_quotes` is the only one: an RFQ is a
 *    question. It is rate limited instead, at one per supplier per day.
 *  - `internal` writes rows inside this system and reaches nothing outside it,
 *    so it opens no gate either. `allocate_suppliers` (T-31) is the first:
 *    what it writes is a *draft*, and G1 is what lets a draft leave the
 *    building (`send_purchase_orders`, T-39).
 *
 *  - `external` reaches outside the building and commits the kitchen to
 *    something: a purchase order, a return, a payment. Every one of them needs
 *    a valid `approvalId` and the gate below refuses it without one (T-38,
 *    ARCHITECTURE.md §1.2).
 */
export type ToolClass = 'read' | 'external_nonbinding' | 'internal' | 'external';

/** What a handler returns: a result, or a failure the model can read. */
export type ToolOutcome =
  | { ok: true; tool: ToolName; data: unknown }
  | {
      ok: false;
      tool: string;
      error: { code: ToolErrorCode; message: string; details?: Readonly<Record<string, string>> };
    };

export interface ToolRegistryEntry {
  name: ToolName;
  /**
   * The description the model is given, carried on the entry rather than
   * looked up again by name: a second list of descriptions is a second thing
   * that can fall out of step with the schemas.
   */
  description: string;
  toolClass: ToolClass;
  /** Phases this tool may be declared in (AI_AGENT.md §3). */
  phases: readonly AgentPhase[];
  argsSchema: z.ZodType;
  /**
   * Validates the raw arguments, then runs. Validation lives inside the handler
   * so every caller gets it: an executor that forgot to validate would hand the
   * model's guesses straight to a query.
   */
  handler: (rawArgs: unknown, ctx: ToolContext) => Promise<ToolOutcome>;
  /**
   * Called once an `external` tool's transaction has committed.
   *
   * The handler cannot do this itself: it runs before the commit, and whatever
   * it woke up could look for rows nobody else can see yet. Must not throw.
   */
  afterCommit?: () => void;
}

/**
 * The executor's approval gate (BACKEND.md §5, step 3).
 *
 * An interface and a token rather than a direct dependency, because the service
 * that implements it lives in `modules/approval` and that module is imported
 * *by* this one's module, not the other way round. It is also what lets the
 * registry fail closed: with no gate bound, an `external` tool is refused
 * rather than run.
 *
 * `runGated` owns the transaction. The handler runs inside it and the approval
 * is marked `CONSUMED` in the same one, so a tool cannot send purchase orders
 * and then fail to record that the approval was spent (decision 8).
 */
export interface ApprovalGatePort {
  runGated(request: {
    toolName: ToolName;
    rawArgs: unknown;
    ctx: ToolContext;
    /** The tool's own handler, called with a context carrying the transaction. */
    handler: (ctx: ToolContext) => Promise<ToolOutcome>;
  }): Promise<ToolOutcome>;
}

export const APPROVAL_GATE = Symbol('APPROVAL_GATE');

export function toolFailure(tool: string, error: ToolError): ToolOutcome {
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
 *
 * One options object rather than four arguments, which `max-params` would
 * refuse and a reader would mis-order.
 */
export function defineTool<TSchema extends z.ZodType>(definition: {
  tool: ToolSchemaDefinition<TSchema>;
  toolClass: ToolClass;
  phases: readonly AgentPhase[];
  handler: (args: z.output<TSchema>, ctx: ToolContext) => Promise<unknown>;
  afterCommit?: () => void;
}): ToolRegistryEntry {
  return {
    ...(definition.afterCommit === undefined ? {} : { afterCommit: definition.afterCommit }),
    name: definition.tool.name,
    description: definition.tool.description,
    toolClass: definition.toolClass,
    phases: definition.phases,
    argsSchema: definition.tool.argsSchema,
    handler: async (rawArgs, ctx): Promise<ToolOutcome> => {
      const parsed = definition.tool.argsSchema.safeParse(rawArgs ?? {});
      if (!parsed.success) {
        const problems = parsed.error.issues
          .map((issue) => `${issue.path.join('.') || '(akar)'}: ${issue.message}`)
          .join('; ');
        return toolFailure(
          definition.tool.name,
          new ToolError(
            'INVALID_ARGUMENTS',
            `Argumen untuk ${definition.tool.name} tidak sah: ${problems}`,
          ),
        );
      }

      try {
        return {
          ok: true,
          tool: definition.tool.name,
          data: await definition.handler(parsed.data, ctx),
        };
      } catch (error) {
        if (error instanceof ToolError) {
          return toolFailure(definition.tool.name, error);
        }
        if (error instanceof PeriodLockedError) {
          return toolFailure(definition.tool.name, new ToolError('PERIOD_LOCKED', error.message));
        }
        // Anything else is a bug or an outage, not something the model can act
        // on: let it reach the filter, the log and the traceId.
        throw error;
      }
    },
  };
}

/**
 * Looks a tool up by name and runs it.
 *
 * Never throws for anything the model did: an unknown tool and bad arguments
 * both come back as a structured failure, because the orchestrator feeds a tool
 * failure back as an observation and lets the model correct itself
 * (AI_AGENT.md §7). The phase check is T-32's and the gate check is T-38's.
 */
export async function runFromRegistry(
  registry: readonly ToolRegistryEntry[],
  name: string,
  call: { rawArgs: unknown; ctx: ToolContext; gate?: ApprovalGatePort | null },
): Promise<ToolOutcome> {
  const entry = registry.find((candidate) => candidate.name === name);
  if (entry === undefined) {
    return toolFailure(
      name,
      new ToolError(
        'TOOL_NOT_FOUND',
        `Tool ${name} tidak ada. Tool yang tersedia: ${registry
          .map((candidate) => candidate.name)
          .join(', ')}.`,
      ),
    );
  }

  if (entry.toolClass !== 'external') {
    return entry.handler(call.rawArgs, call.ctx);
  }

  const gate = call.gate ?? null;
  if (gate === null) {
    // Fail closed. A registry assembled without a gate is a misconfiguration,
    // and the safe reading of a missing gate is "no approval can be verified",
    // not "no approval is needed" (ARCHITECTURE.md §1.2).
    return toolFailure(
      name,
      new ToolError(
        'APPROVAL_REQUIRED',
        `Tool ${name} butuh persetujuan, dan gerbang persetujuan tidak terpasang.`,
      ),
    );
  }

  const outcome = await gate.runGated({
    toolName: entry.name,
    rawArgs: call.rawArgs,
    ctx: call.ctx,
    handler: async (gatedCtx) => entry.handler(call.rawArgs, gatedCtx),
  });
  if (outcome.ok) {
    entry.afterCommit?.();
  }
  return outcome;
}
