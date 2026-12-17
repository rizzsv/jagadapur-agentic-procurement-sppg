import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';

import { AppModule } from './app.module.js';

/**
 * Bootstrap. Hardening (helmet, CORS allowlist, JSON logger, env validation,
 * global prefix and versioning) lands with the health module in KAN-10.
 */
async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  const port = Number(process.env.PORT ?? 8080);
  await app.listen(port);
}

void bootstrap();
