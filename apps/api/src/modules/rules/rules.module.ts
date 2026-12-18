import { Module } from '@nestjs/common';

import { RulesController } from './rules.controller.js';
import { RulesRepository } from './rules.repository.js';
import { RulesService } from './rules.service.js';

/**
 * Rule parameters (T-26). Exports the service because the rule engine (T-29)
 * and the supplier solver (T-31) read their parameters through it.
 */
@Module({
  controllers: [RulesController],
  providers: [RulesRepository, RulesService],
  exports: [RulesService],
})
export class RulesModule {}
