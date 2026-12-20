import { Module } from '@nestjs/common';

import { PrismaModule } from '../../prisma/prisma.module.js';
import { RulesModule } from '../rules/rules.module.js';

import { DashboardClock } from './dashboard.clock.js';
import { DashboardRepository } from './dashboard.repository.js';
import { DashboardService } from './dashboard.service.js';
import { DashboardController } from './presentation/dashboard.controller.js';

/** The period dashboard (T-36). */
@Module({
  imports: [PrismaModule, RulesModule],
  controllers: [DashboardController],
  providers: [DashboardService, DashboardRepository, DashboardClock],
})
export class DashboardModule {}
