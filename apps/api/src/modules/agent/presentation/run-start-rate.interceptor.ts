import {
  HttpException,
  HttpStatus,
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import type { Request } from 'express';
import { catchError, type Observable } from 'rxjs';

import { clientKey } from '../../../common/rate-limit/client-key.js';
import { FixedWindowLimiter } from '../../../common/rate-limit/fixed-window-limiter.js';
import { ConfigService } from '../../../config/config.service.js';
import { describeMinutes } from '../domain/run-admission.js';

/**
 * Keeps one address from spending the runs everybody shares (`run-admission.ts`).
 *
 * An interceptor and not a guard, because it has to see how the request ended.
 * The place is taken before the work, so simultaneous requests cannot slip past,
 * and handed back when no run was started: somebody who waits for a busy agent
 * must not find their own runs gone.
 */
@Injectable()
export class RunStartRateInterceptor implements NestInterceptor {
  private readonly limiter: FixedWindowLimiter;
  private readonly refusal: string;

  public constructor({ env }: ConfigService) {
    const windowMs = env.AGENT_NEW_RUNS_WINDOW_MINUTES * 60_000;
    this.limiter = new FixedWindowLimiter(env.AGENT_MAX_NEW_RUNS_PER_IP, windowMs, () =>
      Date.now(),
    );
    this.refusal = `Batas ${String(env.AGENT_MAX_NEW_RUNS_PER_IP)} run baru per ${describeMinutes(windowMs)} untuk satu jaringan sudah tercapai.`;
  }

  public intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const key = clientKey(context.switchToHttp().getRequest<Request>().ip);
    const waitMs = this.limiter.take(key);
    if (waitMs !== null) {
      throw new HttpException(
        `${this.refusal} Coba lagi dalam ${describeMinutes(waitMs)}.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return next.handle().pipe(
      catchError((error: unknown) => {
        this.limiter.giveBack(key);
        throw error;
      }),
    );
  }
}
