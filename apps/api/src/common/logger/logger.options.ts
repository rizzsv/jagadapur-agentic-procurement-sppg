import type { Params } from 'nestjs-pino';

/**
 * JSON logs to stdout for Cloud Logging (BACKEND.md §8, INFRA.md §7).
 *
 * The redaction list is not decoration. A public repo plus a shared log viewer
 * means an accidentally logged Authorization header or bank account is a real
 * incident, so those paths are removed before anything is written
 * (SECURITY.md §3.7).
 */
export function buildLoggerOptions(level: string, isProduction: boolean): Params {
  return {
    pinoHttp: {
      level,
      // Cloud Logging reads this field as the log message.
      messageKey: 'message',
      ...(isProduction
        ? {}
        : { transport: { target: 'pino-pretty', options: { singleLine: true } } }),
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'res.headers["set-cookie"]',
          '*.apiKey',
          '*.jwt',
          '*.password',
          '*.bankAccount',
          '*.bankAccountHash',
          '*.payload',
        ],
        remove: true,
      },
      autoLogging: {
        // A health probe every few seconds would bury everything else.
        ignore: (req) => req.url === '/api/v1/health',
      },
    },
  };
}
