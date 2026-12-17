import { Injectable } from '@nestjs/common';

import type { Env } from './env.schema.js';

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
}
