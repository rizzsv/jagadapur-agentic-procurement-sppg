/**
 * Errors a read tool raises. Pure: no Nest, no HTTP (BACKEND.md §2.2).
 *
 * `runReadTool` turns these into a structured result rather than letting them
 * escape, because the orchestrator feeds a tool failure back to the model as an
 * observation (AI_AGENT.md §7). An error here is something the model can read
 * and act on; a thrown error it cannot.
 */

export type ToolErrorCode =
  | 'TOOL_NOT_FOUND'
  | 'INVALID_ARGUMENTS'
  | 'MENU_ITEM_INVALID'
  | 'MENU_ITEM_UNIT_UNSUPPORTED'
  | 'MENU_ITEM_CONVERSION_MISSING'
  | 'INGREDIENT_NOT_FOUND'
  | 'PERIOD_NOT_FOUND';

export class ToolError extends Error {
  public readonly code: ToolErrorCode;

  /** Extra context for the model, never a stack trace or a DB detail. */
  public readonly details: Readonly<Record<string, string>> | undefined;

  public constructor(
    code: ToolErrorCode,
    message: string,
    details?: Readonly<Record<string, string>>,
  ) {
    super(message);
    this.name = 'ToolError';
    this.code = code;
    this.details = details;
  }
}
