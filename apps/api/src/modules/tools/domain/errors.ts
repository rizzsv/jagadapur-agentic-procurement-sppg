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
  | 'PERIOD_NOT_FOUND'
  // A period the agent may no longer write to: G5 has locked it
  // (BACKEND.md §2.9).
  | 'PERIOD_LOCKED'
  // A period with work still open, or whose last day has not passed (T-51).
  | 'PERIOD_NOT_CLOSABLE'
  // A service date with no menu day behind it. Reported rather than treated as
  // "nothing to buy": a typo in a date must not look like a period that needs
  // no shopping, least of all to a tool that replaces the drafts.
  | 'SERVICE_DATE_NOT_FOUND'
  // `allocate_suppliers` was asked to plan while some commodities had never
  // been put to a supplier. The message names them, so the next step is
  // `request_quotes` for exactly those (KAN-28 decision 1).
  | 'QUOTES_INCOMPLETE'
  // The approval gate's refusals (T-38, BACKEND.md §5.3). They are tool error
  // codes as well as HTTP codes because the model has to read them: a refused
  // external action is an observation it can act on, not a crash
  // (AI_AGENT.md §7).
  | 'APPROVAL_REQUIRED'
  | 'APPROVAL_EXPIRED'
  | 'APPROVAL_CONSUMED'
  | 'APPROVAL_HASH_MISMATCH'
  // A supplier's account changed or cannot be verified, so nothing is paid
  // until a person has checked it outside this system (T-43).
  | 'BANK_ACCOUNT_CHANGED'
  // `match_invoice` was given a bill this kitchen has not got, or one whose
  // period is closed (T-50).
  | 'INVOICE_NOT_FOUND'
  // The approval is valid but the action cannot be carried out as asked. The
  // gate rolls its `CONSUMED` back, so the call may be repeated (T-39).
  | 'TOOL_STATE_INVALID'
  // Refusals `request_approval` itself can return. `COMPLIANCE_REQUIRED` is
  // the one the agent acts on most: it means "run check_compliance over these
  // drafts first", which is a step it can take (AI_AGENT.md §3).
  | 'COMPLIANCE_REQUIRED'
  | 'RULE_NOT_EXCEPTABLE'
  | 'APPROVAL_TARGET_EMPTY'
  | 'APPROVAL_GATE_UNSUPPORTED'
  | 'APPROVAL_RUN_REQUIRED';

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
