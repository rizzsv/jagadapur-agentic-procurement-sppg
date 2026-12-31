import { Injectable } from '@nestjs/common';
import {
  proposeReturnTool,
  type ProposeReturnArgs,
  type ProposeReturnResult,
} from '@dapurjaga/shared';

import type { ToolContext } from '../tools/domain/context.js';
import { ToolError } from '../tools/domain/errors.js';
import { defineTool, type ToolRegistryEntry } from '../tools/tool-registry.js';
import { requireToolTransaction } from '../tools/tool-transaction.js';

import { ClaimRepository } from './claim.repository.js';
import { OutboxWorker } from './outbox.worker.js';

/**
 * `propose_return` (T-49, AI_AGENT.md §3).
 *
 * Runs inside the gate's transaction, after the gate has rebuilt the payload,
 * and only queues.
 */
@Injectable()
export class ClaimToolsService {
  public constructor(
    private readonly claims: ClaimRepository,
    private readonly worker: OutboxWorker,
  ) {}

  public getRegistry(): readonly ToolRegistryEntry[] {
    return [
      defineTool({
        tool: proposeReturnTool,
        toolClass: 'external',
        phases: ['SETTLE'],
        handler: async (args, ctx) => this.queue(args, ctx),
        afterCommit: () => {
          this.worker.trigger();
        },
      }),
    ];
  }

  private async queue(args: ProposeReturnArgs, ctx: ToolContext): Promise<ProposeReturnResult> {
    const tx = requireToolTransaction(ctx);
    const { approvalId, goodsReceiptId } = args;
    const signed = await this.claims.findSignedPayload(tx, approvalId);
    if (goodsReceiptId !== undefined && goodsReceiptId !== signed.goodsReceiptId) {
      throw new ToolError(
        'TOOL_STATE_INVALID',
        'goodsReceiptId tidak sama dengan yang disetujui. Panggil lagi hanya dengan approvalId; persetujuannya belum terpakai.',
      );
    }

    const claimId = await this.claims.queueClaim(tx, {
      sppgId: ctx.sppgId,
      runId: ctx.runId,
      approvalId,
      signed,
    });
    return {
      claimId,
      kind: signed.kind,
      totalClaimRupiah: signed.totalClaimRupiah,
      status: 'QUEUED',
    };
  }
}
