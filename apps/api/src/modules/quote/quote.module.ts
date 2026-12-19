import { Module } from '@nestjs/common';

import { MockModule } from '../mock/mock.module.js';

import { QuoteRepository } from './quote.repository.js';
import { QuoteService } from './quote.service.js';

/**
 * Quotes and RFQs (T-28). No controller: an RFQ is sent by a tool, not by a
 * client. A webhook route for real supplier callbacks would land here and call
 * `recordQuoteResponse`, which already exists for that reason.
 */
@Module({
  imports: [MockModule],
  providers: [QuoteRepository, QuoteService],
  exports: [QuoteService],
})
export class QuoteModule {}
