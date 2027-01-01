/**
 * How a tool is described to Gemini (AI_AGENT.md §4).
 *
 * One Zod schema per tool lives beside this file; the JSON schema Gemini needs
 * is derived from it with `z.toJSONSchema()` rather than written twice, so the
 * arguments the model is told about and the arguments the handler validates can
 * never drift apart.
 *
 * Pure module: Zod only. Nothing here imports the Google SDK, so the shape is
 * testable without a network or a key.
 */

import { z } from 'zod';

/**
 * Tool names are snake_case (AI_AGENT.md §4).
 *
 * A Zod enum rather than a bare union, because the step plan the model writes
 * names tools (T-33) and that plan is validated: a plan step may point at a
 * tool that exists or at none, never at one the model invented.
 */
export const ToolNameSchema = z.enum([
  'get_menu_plan',
  'compute_requirements',
  'get_inventory',
  'search_catalog',
  'get_reference_price',
  'list_suppliers',
  'request_quotes',
  'allocate_suppliers',
  'check_compliance',
  'collect_quotes',
  'request_approval',
  'create_po_drafts',
  'send_purchase_orders',
  'propose_return',
  'match_invoice',
  'schedule_payment',
  'draft_period_report',
  'lock_period',
]);
export type ToolName = z.infer<typeof ToolNameSchema>;

/**
 * What a tool declares: its name, when to use it and when not to, and the
 * schema of its arguments. Phases and the handler are not here — those belong
 * to the API's registry, because they are about running a tool, not describing
 * one.
 */
export interface ToolSchemaDefinition<TSchema extends z.ZodType = z.ZodType> {
  name: ToolName;
  /** One or two sentences, Indonesian: when to use it, when not to. */
  description: string;
  argsSchema: TSchema;
}

/** The `functionDeclarations` entry Gemini is given (AI_AGENT.md §4). */
export interface ToolFunctionDeclaration {
  name: ToolName;
  description: string;
  parameters: Record<string, unknown>;
}

/**
 * Derives the declaration for one tool.
 *
 * `io: 'input'` matters: a schema with defaults or a transform describes a
 * different shape going in than coming out, and the model is only ever told
 * about what it sends.
 */
export function buildFunctionDeclaration(
  definition: ToolSchemaDefinition,
): ToolFunctionDeclaration {
  // `$schema` is dropped: Gemini's declaration takes an OpenAPI-style subset
  // and rejects fields it does not know, and the dialect is implied there.
  const { $schema: _dialect, ...parameters } = z.toJSONSchema(definition.argsSchema, {
    io: 'input',
  });

  return {
    name: definition.name,
    description: definition.description,
    parameters,
  };
}

/** Declarations for a whole set of tools, in the order given. */
export function buildFunctionDeclarations(
  definitions: readonly ToolSchemaDefinition[],
): ToolFunctionDeclaration[] {
  return definitions.map((definition) => buildFunctionDeclaration(definition));
}
