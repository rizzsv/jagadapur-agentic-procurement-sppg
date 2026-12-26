import {
  HttpException,
  HttpStatus,
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import type { Request } from 'express';

import { FixedWindowLimiter } from '../../../common/rate-limit/fixed-window-limiter.js';
import { ConfigService } from '../../../config/config.service.js';

const WINDOW_MS = 60_000;

/**
 * Slows down one address hammering `POST /auth/demo-login`.
 *
 * `request.ip` and never the `X-Forwarded-For` header itself: the header's left
 * end is whatever the caller wrote there. Express counts `TRUST_PROXY_HOPS`
 * entries from the right, which are the ones our own proxy appended.
 *
 * Per address only. A login costs one query, and a limit shared by everybody
 * would let one visitor lock the others out of the demo.
 */
@Injectable()
export class DemoLoginRateGuard implements CanActivate {
  private readonly limiter: FixedWindowLimiter;

  public constructor(config: ConfigService) {
    this.limiter = new FixedWindowLimiter(config.env.DEMO_LOGIN_MAX_PER_MINUTE, WINDOW_MS, () =>
      Date.now(),
    );
  }

  public canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const waitMs = this.limiter.take(request.ip ?? 'tanpa-alamat');
    if (waitMs !== null) {
      throw new HttpException(
        `Terlalu banyak percobaan masuk. Coba lagi dalam ${String(Math.ceil(waitMs / 1_000))} detik.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return true;
  }
}
