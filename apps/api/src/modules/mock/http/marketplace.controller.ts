import { Controller, Get, Inject, Query } from '@nestjs/common';

import { SearchListingsRequestSchema, type SearchListingsResult } from '@dapurjaga/shared';

import { parseRequest } from '../../../common/validation/parse-request.js';
import { MARKETPLACE_PORT, type MarketplacePort } from '../domain/ports.js';

/**
 * HTTP skin over `MarketplacePort` (BACKEND.md §4).
 *
 * Registered only when `DEMO_MODE=true` — see `MockHttpModule` — so the route
 * is a 404 in any other configuration. It exists so a judge can see the mock
 * with curl; the tools call the same implementation in process, never through
 * this route.
 *
 * Thin by rule (BACKEND.md §2.1): validate, call the port, return what it said.
 */
@Controller({ path: 'mock/marketplace', version: '1' })
export class MockMarketplaceController {
  public constructor(@Inject(MARKETPLACE_PORT) private readonly marketplace: MarketplacePort) {}

  @Get('listings')
  public async listings(@Query() query: Record<string, unknown>): Promise<SearchListingsResult> {
    return this.marketplace.searchListings(parseRequest(SearchListingsRequestSchema, query));
  }
}
