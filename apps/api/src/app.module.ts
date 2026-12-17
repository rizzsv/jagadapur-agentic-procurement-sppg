import { Module } from '@nestjs/common';

/**
 * Root module. Feature modules are added per phase (BACKEND.md §1); phase 1
 * carries configuration, health and Prisma only.
 */
@Module({
  imports: [],
})
export class AppModule {}
