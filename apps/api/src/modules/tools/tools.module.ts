import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { MockModule } from '../mock/mock.module.js';
import { QuoteModule } from '../quote/quote.module.js';
import { RulesModule } from '../rules/rules.module.js';

import { AllocationRepository } from './allocation.repository.js';
import { AllocationService } from './allocation.service.js';
import { ComplianceRepository } from './compliance.repository.js';
import { ComplianceService } from './compliance.service.js';
import { ReadToolsService } from './read-tools.service.js';
import { SourcingDataService } from './sourcing-data.service.js';
import { SourcingToolsService } from './sourcing-tools.service.js';
import {
  ToolRegistryService,
  TOOL_REGISTRY_SOURCES,
  type ToolRegistrySource,
} from './tool-registry.service.js';
import { ToolsRepository } from './tools.repository.js';

/**
 * Agent tools (T-27, T-28, T-29, T-31). No controller: tools are called by the
 * orchestrator (T-32) through the executor (T-38), never over HTTP by a client.
 *
 * `ToolRegistryService` is the single lookup both of them will use; the services
 * behind it are split by what their handlers are allowed to do, not by
 * convenience: `ReadToolsService` writes nothing at all, `SourcingToolsService`
 * sends RFQs, and `AllocationService` is the only one that writes purchase
 * order drafts.
 */
@Module({
  imports: [AuditModule, RulesModule, MockModule, QuoteModule],
  providers: [
    ToolsRepository,
    AllocationRepository,
    AllocationService,
    ComplianceRepository,
    ComplianceService,
    SourcingDataService,
    ReadToolsService,
    SourcingToolsService,
    {
      // A rest parameter, so adding a source is one line here and nothing in
      // `ToolRegistryService`, which only ever asks a source for its entries.
      provide: TOOL_REGISTRY_SOURCES,
      useFactory: (...sources: ToolRegistrySource[]): ToolRegistrySource[] => sources,
      inject: [ReadToolsService, SourcingToolsService, AllocationService, ComplianceService],
    },
    ToolRegistryService,
  ],
  exports: [ReadToolsService, ComplianceService, AllocationService, ToolRegistryService],
})
export class ToolsModule {}
