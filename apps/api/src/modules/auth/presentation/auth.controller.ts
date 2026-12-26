import { Body, Controller, Get, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { DemoLoginRequestSchema, type DemoLoginResponse, type MeResponse } from '@dapurjaga/shared';

import { CurrentUser, Public } from '../../../common/decorators/auth.decorators.js';
import type { AuthenticatedUser } from '../../../common/guards/authenticated-user.js';
import { parseRequest } from '../../../common/validation/parse-request.js';
import { AuthService } from '../auth.service.js';

import { DemoLoginRateGuard } from './demo-login-rate.guard.js';

/**
 * Signing in and reading yourself back (BACKEND.md §4).
 *
 * Thin by rule: validate, call the service, return the DTO.
 */
@Controller({ version: '1' })
export class AuthController {
  public constructor(private readonly auth: AuthService) {}

  /**
   * The only write-shaped route in the system that is public, and it writes
   * nothing: it reads a seeded user and signs a token.
   *
   * 200 rather than 201 because nothing was created. A `POST` that answers 201
   * invites a client to look for a `Location` header that will never exist.
   *
   * No `AuditEvent`: the trail records changes to data, and this changes none.
   * Recording every login would also mean recording, in an append-only log the
   * audit page renders, a row per button press on a demo stand.
   */
  @Public()
  @UseGuards(DemoLoginRateGuard)
  @Post('auth/demo-login')
  @HttpCode(HttpStatus.OK)
  public async demoLogin(@Body() body: unknown): Promise<DemoLoginResponse> {
    return this.auth.demoLogin(parseRequest(DemoLoginRequestSchema, body), new Date());
  }

  /** Who the token says you are, with the name the panel shows in its header. */
  @Get('me')
  public async me(@CurrentUser() user: AuthenticatedUser): Promise<MeResponse> {
    return this.auth.me(user);
  }
}
