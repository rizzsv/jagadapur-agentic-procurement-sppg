import 'reflect-metadata';

import { VersioningType, type NestApplicationOptions } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import helmet from 'helmet';
import { Logger as PinoLogger } from 'nestjs-pino';

import { AppModule } from './app.module.js';
import { DomainExceptionFilter } from './common/filters/domain-exception.filter.js';
import { parseEnv, type Env } from './config/env.schema.js';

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
  const app = await NestFactory.create(AppModule.forRoot(env), options);

  const logger = app.get(PinoLogger);
  app.useLogger(logger);
  app.flushLogs();

  app.use(helmet());
  app.enableCors({
    origin: env.CORS_ORIGINS,
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['authorization', 'content-type', 'idempotency-key', 'last-event-id'],
    credentials: false,
    maxAge: 86_400,
  });

  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });

  // No global ValidationPipe on purpose. Nest's pipe is built on
  // class-validator, and BACKEND.md §2.3 settles validation on Zod from
  // packages/shared so one schema serves the HTTP boundary, the tool arguments
  // and the mock responses. Registering it anyway is not harmless: Nest logs
  // "class-validator package is missing" and the process stays alive without
  // ever listening. A Zod pipe arrives with the first DTO.
  app.useGlobalFilters(new DomainExceptionFilter());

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
