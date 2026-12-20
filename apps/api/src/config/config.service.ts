import { Injectable } from '@nestjs/common';

import { INSECURE_DEV_JWT_SECRET, type Env } from './env.schema.js';

/**
 * Validated configuration, injected rather than read from process.env.
 *
 * Nothing outside this module touches process.env: that is what makes "the app
 * refuses to start on bad configuration" true rather than aspirational
 * (INFRA.md §2).
 */
@Injectable()
export class ConfigService {
  public constructor(public readonly env: Env) {}

  public get isProduction(): boolean {
    return this.env.NODE_ENV === 'production';
  }

  /** Demo and mock routes exist only when this is on (BACKEND.md §2.10). */
  public get isDemoMode(): boolean {
    return this.env.DEMO_MODE;
  }

  /** The replayed-fixture routes exist only when this is on (BACKEND.md §4). */
  public get hasDemoEndpoints(): boolean {
    return this.env.DEMO_ENDPOINTS;
  }

  /**
   * The signing key, with the development fallback made explicit.
   *
   * `parseEnv` already refuses to start production without `JWT_SECRET`, so the
   * fallback can only be reached outside production. Reading it through a
   * getter rather than scattering `?? DEV` keeps that single point true, and
   * `usesInsecureJwtSecret` is what makes the boot log say so out loud.
   */
  public get jwtSecret(): string {
    return this.env.JWT_SECRET ?? INSECURE_DEV_JWT_SECRET;
  }

  public get usesInsecureJwtSecret(): boolean {
    return this.env.JWT_SECRET === undefined;
  }

  /**
   * The mock payment failure rate as basis points, which is how the decision
   * is made (`mock/domain/payment-decision.ts`). Converting here rather than
   * there keeps the comparison in whole numbers: a rate of 0 compared as a
   * float is how "never fails" becomes "fails once in ten thousand".
   */
  public get mockPaymentFailureRateBasisPoints(): number {
    return Math.round(this.env.MOCK_PAYMENT_FAILURE_RATE * 10_000);
  }
}
