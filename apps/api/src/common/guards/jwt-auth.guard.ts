/**
 * The global authentication guard (ADR-006, BACKEND.md §3).
 *
 * Global rather than per-controller, because the failure mode of per-controller
 * is a route somebody forgot. Here a new route is protected the moment it
 * exists, and opening one is a visible `@Public()` in the diff.
 *
 * It never decides *what* a user may do, only who they are. Role checks are
 * `RolesGuard`, so "is this a valid token" and "may this role do this" fail
 * with different status codes and cannot be confused for one another: 401 means
 * sign in, 403 means signing in again will not help.
 */

import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';

import { IS_PUBLIC_KEY } from '../decorators/auth.decorators.js';
import { AuthTokenService } from '../../modules/auth/auth-token.service.js';

import type { AuthenticatedUser } from './authenticated-user.js';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  public constructor(
    private readonly reflector: Reflector,
    private readonly tokens: AuthTokenService,
  ) {}

  public canActivate(context: ExecutionContext): boolean {
    // Handler before class, so a public route inside a protected controller is
    // possible and a protected route inside a public one is too.
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic ?? false) {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request & { user?: AuthenticatedUser }>();
    const user = this.tokens.authenticate(request.headers.authorization);
    if (user === null) {
      // One message for every reason a token failed — missing, forged, expired.
      // Telling the caller which one would tell an attacker whether a token
      // they hold is merely stale or was never valid (SECURITY.md).
      throw new UnauthorizedException('Butuh token yang sah di header Authorization');
    }

    request.user = user;
    return true;
  }
}
