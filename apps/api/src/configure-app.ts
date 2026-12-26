import { VersioningType } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';

import { DomainExceptionFilter } from './common/filters/domain-exception.filter.js';
import type { Env } from './config/env.schema.js';

/**
 * The HTTP settings of the deployed process, apart from `main.ts` so that a test
 * can start an app with the same ones.
 */
export function configureApp(app: NestExpressApplication, env: Env): void {
  // How many proxies stand in front, so `request.ip` is the address they saw
  // and not one the caller put in `X-Forwarded-For`.
  app.set('trust proxy', env.TRUST_PROXY_HOPS);

  app.use(helmet());
  app.enableCors({
    origin: env.WEB_ORIGINS,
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
}
