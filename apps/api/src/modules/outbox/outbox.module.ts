import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { MockModule } from '../mock/mock.module.js';

import { OutboxChannels, OutboxDispatcher } from './outbox.dispatcher.js';
import { OutboxRepository } from './outbox.repository.js';
import { OutboxWorker } from './outbox.worker.js';
import { PaymentRepository } from './payment.repository.js';
import { PaymentSender } from './payment.sender.js';
import { PaymentToolsService } from './payment-tools.service.js';
import { PurchaseOrderToolsService } from './purchase-order-tools.service.js';

/**
 * Everything that leaves the building goes through here (ADR-004).
 *
 * `ToolsModule` imports this one for `send_purchase_orders` and
 * `schedule_payment`, never the other way round: only plain files are taken from the tools side.
 */
@Module({
  imports: [AuditModule, MockModule],
  providers: [
    OutboxRepository,
    PaymentRepository,
    PaymentSender,
    OutboxChannels,
    OutboxDispatcher,
    OutboxWorker,
    PurchaseOrderToolsService,
    PaymentToolsService,
  ],
  exports: [PurchaseOrderToolsService, PaymentToolsService],
})
export class OutboxModule {}
