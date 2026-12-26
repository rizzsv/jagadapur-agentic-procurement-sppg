import { Injectable } from '@nestjs/common';
import {
  sendPurchaseOrdersTool,
  type SendPurchaseOrdersArgs,
  type SendPurchaseOrdersResult,
} from '@dapurjaga/shared';

import type { ToolContext } from '../tools/domain/context.js';
import { ToolError } from '../tools/domain/errors.js';
import { defineTool, type ToolRegistryEntry } from '../tools/tool-registry.js';
import { requireToolTransaction } from '../tools/tool-transaction.js';

import { OutboxRepository } from './outbox.repository.js';
import { OutboxWorker } from './outbox.worker.js';

/**
 * `send_purchase_orders` (T-39, AI_AGENT.md §3).
 *
 * Runs inside the gate's transaction and only queues. Calling a supplier from
 * here would send orders for an approval whose `CONSUMED` can still roll back.
 */
@Injectable()
export class PurchaseOrderToolsService {
  public constructor(
    private readonly outbox: OutboxRepository,
    private readonly worker: OutboxWorker,
  ) {}

  public getRegistry(): readonly ToolRegistryEntry[] {
    return [
      defineTool({
        tool: sendPurchaseOrdersTool,
        toolClass: 'external',
        phases: ['EXECUTE'],
        handler: async (args, ctx) => this.queue(args, ctx),
        afterCommit: () => {
          this.worker.trigger();
        },
      }),
    ];
  }

  private async queue(
    args: SendPurchaseOrdersArgs,
    ctx: ToolContext,
  ): Promise<SendPurchaseOrdersResult> {
    const tx = requireToolTransaction(ctx);
    const signed = await this.outbox.findSignedPayload(tx, args.approvalId);
    const signedIds = signed.orders.map((order) => order.poDraftId);

    const { targetIds = [] } = args;
    if (targetIds.length > 0 && !isSameSet(targetIds, signedIds)) {
      throw new ToolError(
        'TOOL_STATE_INVALID',
        `targetIds tidak sama dengan ${String(signedIds.length)} PO yang disetujui. Panggil lagi tanpa targetIds; persetujuannya belum terpakai.`,
      );
    }

    const queued = await this.outbox.queueOrders(tx, {
      sppgId: ctx.sppgId,
      approvalId: args.approvalId,
      signed,
    });
    if (!queued) {
      throw new ToolError(
        'TOOL_STATE_INVALID',
        'Ada PO yang bukan draf lagi, atau periodenya sudah dikunci. Tidak ada yang diantrekan.',
      );
    }

    return {
      queuedCount: signed.orderCount,
      totalRupiah: signed.grandTotalRupiah,
      orders: signed.orders.map(({ poDraftId, number, supplierCode, totalRupiah }) => ({
        poId: poDraftId,
        number,
        supplierCode,
        totalRupiah,
      })),
    };
  }
}

function isSameSet(left: readonly string[], right: readonly string[]): boolean {
  const wanted = new Set(right);
  return new Set(left).size === wanted.size && left.every((id) => wanted.has(id));
}
