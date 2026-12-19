import { Module } from '@nestjs/common';

import { MockModule } from '../mock/mock.module.js';
import { QuoteModule } from '../quote/quote.module.js';
import { RulesModule } from '../rules/rules.module.js';

import { ComplianceRepository } from './compliance.repository.js';
import { ComplianceService } from './compliance.service.js';
import { ReadToolsService } from './read-tools.service.js';
import { SourcingDataService } from './sourcing-data.service.js';
import { SourcingToolsService } from './sourcing-tools.service.js';
import { ToolRegistryService } from './tool-registry.service.js';
import { ToolsRepository } from './tools.repository.js';

/**
 * Agent tools (T-27, T-28, T-29). No controller: tools are called by the
 * orchestrator (T-32) through the executor (T-38), never over HTTP by a client.
 *
 * `ToolRegistryService` is the single lookup both of them will use; the two
 * services behind it are split by what their handlers are allowed to do, not
 * by convenience.
 */
@Module({
  imports: [RulesModule, MockModule, QuoteModule],
  providers: [
    ToolsRepository,
    ComplianceRepository,
    ComplianceService,
    SourcingDataService,
    ReadToolsService,
    SourcingToolsService,
    ToolRegistryService,
  ],
  exports: [ReadToolsService, ComplianceService, ToolRegistryService],
})
export class ToolsModule {}
