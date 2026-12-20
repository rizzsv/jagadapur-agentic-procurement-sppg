import { Module } from '@nestjs/common';

import { AuditService } from './application/audit.service.js';
import { AuditRepository } from './infrastructure/audit.repository.js';
import { AuditController } from './presentation/audit.controller.js';

/**
 * The append-only trail (T-34).
 *
 * Exported because every module that changes data writes an event: the agent
 * run's lifecycle and steps, the RFQs, the draft purchase orders, the rule
 * check. Nothing is imported from those modules in return — the trail knows
 * what an event looks like and nothing about what caused one, which is what
 * keeps it from growing a dependency on every feature in the system.
 */
@Module({
  controllers: [AuditController],
  providers: [AuditRepository, AuditService],
  exports: [AuditService],
})
export class AuditModule {}
