import { Injectable } from '@nestjs/common';
import { requestQuotesTool } from '@dapurjaga/shared';

import { QuoteService } from '../quote/quote.service.js';

import { defineTool, type ToolRegistryEntry } from './tool-registry.js';

/**
 * The tools that reach outside the process without opening a gate (T-28).
 *
 * `request_quotes` is the only one, and it is separate from `ReadToolsService`
 * for a reason worth keeping: that service's promise is that none of its
 * handlers write anything. This one writes Quote rows and sends an RFQ, so it
 * lives apart rather than quietly falsifying that promise.
 *
 * It opens no gate because an RFQ commits nobody to anything (AI_AGENT.md §3).
 * What stops an agent in a loop from asking twenty suppliers twenty times is
 * the rate limit, enforced in the database (BACKEND.md §5).
 */
@Injectable()
export class SourcingToolsService {
  private readonly registry: readonly ToolRegistryEntry[];

  public constructor(private readonly quotes: QuoteService) {
    this.registry = [
      defineTool({
        tool: requestQuotesTool,
        toolClass: 'external_nonbinding',
        phases: ['SOURCE'],
        handler: (args, ctx) => this.quotes.requestQuotes(args, ctx),
      }),
    ];
  }

  public getRegistry(): readonly ToolRegistryEntry[] {
    return this.registry;
  }
}
