import { Module } from '@nestjs/common';

import { ActiveUserGuard } from '../../common/guards/active-user.guard.js';
import { PrismaModule } from '../../prisma/prisma.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { OutboxModule } from '../outbox/outbox.module.js';
import { RulesModule } from '../rules/rules.module.js';

import { InvoiceMatcher } from './application/invoice-matcher.service.js';
import { InvoiceToolsService } from './application/invoice-tools.service.js';
import { InvoiceService } from './application/invoice.service.js';
import { InvoiceRepository } from './infrastructure/invoice.repository.js';
import { InvoiceController } from './presentation/invoice.controller.js';

/** Supplier bills: recording them and matching them (T-50). */
@Module({
  imports: [PrismaModule, AuditModule, AuthModule, RulesModule, OutboxModule],
  controllers: [InvoiceController],
  providers: [
    InvoiceRepository,
    InvoiceMatcher,
    InvoiceService,
    InvoiceToolsService,
    ActiveUserGuard,
  ],
  exports: [InvoiceToolsService],
})
export class InvoiceModule {}
