import {
  ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { ErrorEnvelope } from '@dapurjaga/shared';
import type { Request, Response } from 'express';
import { randomUUID } from 'node:crypto';

/**
 * Maps every error to the single envelope of BACKEND.md §3.
 *
 * Two rules the gates depend on (SECURITY.md §3.6): the client never receives a
 * stack trace, and every 5xx carries a traceId that appears in the server log,
 * so a failure can be investigated without leaking internals to whoever hit it.
 */
/**
 * The status to code mapping of BACKEND.md §3. A lookup table rather than a
 * switch, so the error vocabulary is one readable list.
 */
/** Anything at or above this is ours to explain, not the caller's to see. */
const SERVER_ERROR_THRESHOLD = 500;

const CODE_BY_STATUS: Readonly<Record<number, string>> = {
  [HttpStatus.BAD_REQUEST]: 'VALIDATION_ERROR',
  [HttpStatus.UNAUTHORIZED]: 'UNAUTHORIZED',
  [HttpStatus.FORBIDDEN]: 'FORBIDDEN',
  [HttpStatus.NOT_FOUND]: 'NOT_FOUND',
  [HttpStatus.CONFLICT]: 'CONFLICT',
  [HttpStatus.GONE]: 'APPROVAL_EXPIRED',
  [HttpStatus.UNPROCESSABLE_ENTITY]: 'RULE_VIOLATION',
  [HttpStatus.TOO_MANY_REQUESTS]: 'RATE_LIMITED',
};

@Catch()
export class DomainExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(DomainExceptionFilter.name);

  public catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const response = context.getResponse<Response>();
    const request = context.getRequest<Request>();
    const traceId = this.readTraceId(request);

    const status =
      exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;

    const { code, message } = this.describe(exception, status);

    if (status >= SERVER_ERROR_THRESHOLD) {
      this.logger.error(
        { traceId, route: request.url, code },
        exception instanceof Error ? exception.stack : 'Unknown error',
      );
    }

    const envelope: ErrorEnvelope = {
      error: { code, message, traceId },
    };
    response.status(status).json(envelope);
  }

  private readTraceId(request: Request): string {
    const header = request.headers['x-request-id'];
    if (typeof header === 'string' && header.length > 0) {
      return header;
    }
    return randomUUID();
  }

  private describe(exception: unknown, status: number): { code: string; message: string } {
    if (status >= SERVER_ERROR_THRESHOLD) {
      // Deliberately generic: the detail is in the log, under the traceId.
      return { code: 'INTERNAL_ERROR', message: 'Terjadi kesalahan di server' };
    }

    if (exception instanceof HttpException) {
      const payload = exception.getResponse();
      if (typeof payload === 'string') {
        return { code: this.codeForStatus(status), message: payload };
      }
      if (typeof payload === 'object' && 'message' in payload) {
        const { message } = payload;
        return {
          code: this.codeForStatus(status),
          message: Array.isArray(message) ? message.join(', ') : String(message),
        };
      }
    }

    return { code: this.codeForStatus(status), message: 'Permintaan tidak dapat diproses' };
  }

  private codeForStatus(status: number): string {
    return CODE_BY_STATUS[status] ?? 'REQUEST_FAILED';
  }
}
