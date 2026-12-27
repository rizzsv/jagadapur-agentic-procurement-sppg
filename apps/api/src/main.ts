import 'reflect-metadata';

import type { NestApplicationOptions } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger as PinoLogger } from 'nestjs-pino';

import { AppModule } from './app.module.js';
import { parseEnv, type Env } from './config/env.schema.js';
import { configureApp } from './configure-app.js';

/**
 * Reads and validates the environment before anything else exists.
 *
 * Deliberately outside Nest: an error thrown during module construction is
 * swallowed by the buffered logger, and the process then hangs with no output.
 * Here the reason is written to stderr and the exit code is non-zero, so a bad
 * revision fails visibly instead of never becoming ready (INFRA.md §2).
 */
function readEnv(): Env {
  try {
    return parseEnv(process.env);
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : 'Konfigurasi environment tidak sah'}\n`,
    );
    process.exit(1);
  }
}

async function bootstrap(): Promise<void> {
  const env = readEnv();
  // Nest types its options as a class, so a plain literal trips
  // no-unsafe-class-instance-assignment even though this is the documented API.
  // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment
  const options: NestApplicationOptions = { bufferLogs: true };
  const app = await NestFactory.create<NestExpressApplication>(AppModule.forRoot(env), options);

  const logger = app.get(PinoLogger);
  app.useLogger(logger);
  app.flushLogs();

  configureApp(app, env);

  // Cloud Run sends SIGTERM before stopping a revision; without this, in-flight
  // requests and the Prisma pool are cut rather than closed.
  app.enableShutdownHooks();

  await app.listen(env.PORT, '0.0.0.0');
  logger.log(
    `API listening on port ${String(env.PORT)} (${env.NODE_ENV}, commit ${env.COMMIT_SHA})`,
  );
}

bootstrap().catch((error: unknown) => {
  process.stderr.write(
    `Gagal menjalankan API: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exit(1);
});
