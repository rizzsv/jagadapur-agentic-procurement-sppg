/**
 * What the dashboard treats as "now" (T-36).
 *
 * A separate provider rather than `new Date()` inside the service, for two
 * reasons that pull the same way. The honest one: `nextServiceDate` is entirely
 * a function of today, so a test that cannot move today cannot test it. The
 * practical one: the demo data cooks in January 2027, so on any real today the
 * active period is wholly in the future and the first screen a judge opens
 * would say "no service date left".
 *
 * `DEMO_AS_OF` is therefore a date the deployment sets, not a date in the code.
 * Hardcoding 2027-01-03 anywhere would make the demo work and the product
 * wrong, and the two would be indistinguishable from the outside.
 */

import { Injectable } from '@nestjs/common';

import { ConfigService } from '../../config/config.service.js';

import { middayWibAsUtc } from './domain/wib.js';

@Injectable()
export class DashboardClock {
  public constructor(private readonly config: ConfigService) {}

  public now(): Date {
    const override = this.config.env.DEMO_AS_OF;
    return override === undefined ? new Date() : middayWibAsUtc(override);
  }
}
