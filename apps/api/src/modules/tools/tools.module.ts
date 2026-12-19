import { Module } from '@nestjs/common';

import { RulesModule } from '../rules/rules.module.js';

import { ReadToolsService } from './read-tools.service.js';
import { ToolsRepository } from './tools.repository.js';

/**
 * Agent tools (T-27). No controller: tools are called by the orchestrator
 * (T-32) through the executor (T-38), never over HTTP by a client.
 */
@Module({
  imports: [RulesModule],
  providers: [ToolsRepository, ReadToolsService],
  exports: [ReadToolsService],
})
export class ToolsModule {}
