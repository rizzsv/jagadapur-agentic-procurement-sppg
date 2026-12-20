import { Controller, Get, Header } from '@nestjs/common';
import type { HealthResponse } from '@dapurjaga/shared';

import { Public } from '../../common/decorators/auth.decorators.js';

import { HealthService } from './health.service.js';

/**
 * Thin by rule (BACKEND.md §2.1): it maps a route to a service call and
 * returns a DTO. No business logic lives here.
 */
@Controller({ path: 'health', version: '1' })
export class HealthController {
  public constructor(private readonly healthService: HealthService) {}

  /**
   * Public, unauthenticated, and uncached. Cloud Run and Neon both cold start,
   * so this is also the endpoint used to warm the stack before a demo
   * (INFRA.md §5).
   */
  @Public()
  @Get()
  @Header('cache-control', 'no-store')
  public async check(): Promise<HealthResponse> {
    return this.healthService.check();
  }
}
