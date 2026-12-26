import { Injectable } from '@nestjs/common';
import {
  schedulePaymentTool,
  type SchedulePaymentArgs,
  type SchedulePaymentResult,
} from '@dapurjaga/shared';

import type { ToolContext } from '../tools/domain/context.js';
import { ToolError } from '../tools/domain/errors.js';
import { defineTool, type ToolRegistryEntry } from '../tools/tool-registry.js';
import { requireToolTransaction } from '../tools/tool-transaction.js';

import { isSameSet } from './domain/same-set.js';
import { OutboxWorker } from './outbox.worker.js';
import { PaymentRepository } from './payment.repository.js';

/**
 * `schedule_payment` (T-43, AI_AGENT.md §3).
 *
 * Runs inside the gate's transaction, after the gate has rebuilt the payload
 * and judged the accounts, and only queues.
 */
@Injectable()
export class PaymentToolsService {
  public constructor(
    private readonly payments: PaymentRepository,
    private readonly worker: OutboxWorker,
  ) {}

  public getRegistry(): readonly ToolRegistryEntry[] {
    return [
      defineTool({
        tool: schedulePaymentTool,
        toolClass: 'external',
        phases: ['SETTLE'],
        handler: async (args, ctx) => this.queue(args, ctx),
        afterCommit: () => {
          this.worker.trigger();
        },
      }),
    ];
  }

  private async queue(args: SchedulePaymentArgs, ctx: ToolContext): Promise<SchedulePaymentResult> {
    const tx = requireToolTransaction(ctx);
    const signed = await this.payments.findSignedPayload(tx, args.approvalId);

    const { invoiceIds = [], scheduledFor = signed.scheduledFor } = args;
    const signedIds = signed.invoices.map((invoice) => invoice.invoiceId);
    if (
      (invoiceIds.length > 0 && !isSameSet(invoiceIds, signedIds)) ||
      scheduledFor !== signed.scheduledFor
    ) {
      throw new ToolError(
        'TOOL_STATE_INVALID',
        'invoiceIds atau scheduledFor tidak sama dengan yang disetujui. Panggil lagi hanya dengan approvalId; persetujuannya belum terpakai.',
      );
    }

    await this.payments.queuePayments(tx, {
      sppgId: ctx.sppgId,
      approvalId: args.approvalId,
      signed,
    });
    return {
      queuedCount: signed.invoiceCount,
      totalRupiah: signed.totalRupiah,
      scheduledFor: signed.scheduledFor,
      payments: signed.invoices.map(({ invoiceId, number, supplierCode, amountRupiah }) => ({
        invoiceId,
        invoiceNumber: number,
        supplierCode,
        amountRupiah,
      })),
    };
  }
}
