import { Injectable } from '@nestjs/common';
import {
  matchInvoiceTool,
  type MatchInvoiceArgs,
  type MatchInvoiceResult,
} from '@dapurjaga/shared';

import type { ToolContext } from '../../tools/domain/context.js';
import { ToolError } from '../../tools/domain/errors.js';
import { defineTool, type ToolRegistryEntry } from '../../tools/tool-registry.js';
import { InvoiceError } from '../domain/errors.js';

import { InvoiceMatcher } from './invoice-matcher.service.js';

/** `match_invoice` (T-50, AI_AGENT.md §3): writes here, reaches nobody outside. */
@Injectable()
export class InvoiceToolsService {
  public constructor(private readonly matcher: InvoiceMatcher) {}

  public getRegistry(): readonly ToolRegistryEntry[] {
    return [
      defineTool({
        tool: matchInvoiceTool,
        toolClass: 'internal',
        phases: ['SETTLE'],
        handler: async (args, ctx) => this.match(args, ctx),
      }),
    ];
  }

  private async match(args: MatchInvoiceArgs, ctx: ToolContext): Promise<MatchInvoiceResult> {
    try {
      return await this.matcher.match({
        sppgId: ctx.sppgId,
        targets: args.invoiceIds ?? [],
        rules: { version: ctx.ruleConfigVersion },
        actor: { user: null, runId: ctx.runId },
      });
    } catch (error) {
      if (error instanceof InvoiceError && error.code === 'INVOICE_NOT_FOUND') {
        throw new ToolError('INVOICE_NOT_FOUND', error.message);
      }
      throw error;
    }
  }
}
