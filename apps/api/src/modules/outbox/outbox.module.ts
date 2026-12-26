import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { MockModule } from '../mock/mock.module.js';

import { OutboxDispatcher } from './outbox.dispatcher.js';
import { OutboxRepository } from './outbox.repository.js';
import { OutboxWorker } from './outbox.worker.js';
import { PurchaseOrderToolsService } from './purchase-order-tools.service.js';

/**
 * Everything that leaves the building goes through here (ADR-004).
 *
 * `ToolsModule` imports this one for `send_purchase_orders`, never the other
 * way round: only plain files are taken from the tools side.
 */
@Module({
  imports: [AuditModule, MockModule],
  providers: [OutboxRepository, OutboxDispatcher, OutboxWorker, PurchaseOrderToolsService],
  exports: [PurchaseOrderToolsService],
})
export class OutboxModule {}
