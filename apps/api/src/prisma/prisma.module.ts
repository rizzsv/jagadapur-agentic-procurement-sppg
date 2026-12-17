import { Global, Module } from '@nestjs/common';

import { ConfigService } from '../config/config.service.js';
import { PrismaService } from './prisma.service.js';

/**
 * Global so repositories inject PrismaService without every feature module
 * re-importing it. The connection string comes from validated config, never
 * from process.env directly.
 */
@Global()
@Module({
  providers: [
    {
      provide: PrismaService,
      useFactory: (config: ConfigService): PrismaService =>
        new PrismaService(config.env.DATABASE_URL),
      inject: [ConfigService],
    },
  ],
  exports: [PrismaService],
})
export class PrismaModule {}
