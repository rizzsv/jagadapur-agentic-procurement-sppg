/**
 * How an approval refuses (T-38, BACKEND.md §3).
 *
 * One error type with a code from the shared list, because the same refusal has
 * to arrive in two very different places: as an HTTP body a card reads, and as
 * a structured observation the model reads without the run dying
 * (AI_AGENT.md §7). A thrown `ApprovalError` is translated at each edge; it
 * never reaches a client as a stack trace.
 *
 * Pure module: no Nest, no HTTP (ARCHITECTURE.md §3).
 */

import { APPROVAL_ERROR_STATUS, type ApprovalErrorCode } from '@dapurjaga/shared';

export class ApprovalError extends Error {
  public readonly code: ApprovalErrorCode;

  /** The status BACKEND.md §3 fixes for this code. */
  public readonly status: number;

  /**
   * Extra context for the reader, in the same spirit as `ToolError.details`:
   * ids, gate names, tool names. Never a stack trace, never a query, and never
   * the payload — the payload is what `GET /approvals/:id` is for.
   */
  public readonly details: Readonly<Record<string, string>> | undefined;

  public constructor(
    code: ApprovalErrorCode,
    message: string,
    details?: Readonly<Record<string, string>>,
  ) {
    super(message);
    this.name = 'ApprovalError';
    this.code = code;
    this.status = APPROVAL_ERROR_STATUS[code];
    this.details = details;
  }
}

/** Narrowing helper, so a catch block does not reach for `instanceof` twice. */
export function isApprovalError(error: unknown): error is ApprovalError {
  return error instanceof ApprovalError;
}
