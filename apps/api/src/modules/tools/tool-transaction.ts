import type { ToolContext } from './domain/context.js';
import { ToolError } from './domain/errors.js';
import type { ApprovalTx } from '../approval/infrastructure/approval.repository.js';

/**
 * Narrows `ToolContext.tx` for a gated external tool (T-38 decision 8).
 *
 * The context carries the transaction as `unknown` because `domain/` may not
 * name a Prisma type. This is the one place that cast happens, and it refuses
 * rather than falling back to a fresh client: a handler that wrote outside the
 * gate's transaction would be a handler whose approval could be marked
 * `CONSUMED` while its own write rolled back — exactly the double-spend the
 * gate exists to prevent (SECURITY.md §1).
 */
export function requireToolTransaction(ctx: ToolContext): ApprovalTx {
  if (ctx.tx === undefined || ctx.tx === null) {
    throw new ToolError(
      'APPROVAL_REQUIRED',
      'Tool eksternal ini harus dijalankan lewat gerbang persetujuan, bukan langsung.',
    );
  }
  return ctx.tx as ApprovalTx;
}
