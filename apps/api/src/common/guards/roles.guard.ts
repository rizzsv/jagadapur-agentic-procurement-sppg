/**
 * The role check (BACKEND.md §3).
 *
 * A separate guard from authentication so the two failures stay distinct: 401
 * says sign in, 403 says signing in again will not help. Collapsing them into
 * one guard is how an API ends up telling a Mitra to log in again, forever.
 *
 * Runs globally too, and does nothing on a route with no `@Roles()`: reading is
 * open to all three roles by decision, and the trail is only a control if the
 * people it describes can read it. Only `POST /agent-runs` names a role today.
 */

import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { UserRole } from '@dapurjaga/shared';
import type { Request } from 'express';

import { ROLES_KEY } from '../decorators/auth.decorators.js';

import type { AuthenticatedUser } from './authenticated-user.js';

@Injectable()
export class RolesGuard implements CanActivate {
  public constructor(private readonly reflector: Reflector) {}

  public canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<readonly UserRole[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (required === undefined || required.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request & { user?: AuthenticatedUser }>();
    const user = request.user;
    if (user === undefined) {
      // A route with @Roles() and @Public() together. Refused rather than
      // allowed: the two decorators contradict each other, and the safe reading
      // of a contradiction about access is the closed one.
      throw new ForbiddenException('Route ini butuh peran tertentu dan karena itu butuh login');
    }

    if (!required.includes(user.role)) {
      // The message names what is required, not who the caller is. It is
      // actionable (ask the Pengawas Keuangan to run it) without confirming
      // anything about the account that asked.
      throw new ForbiddenException(`Aksi ini hanya untuk peran: ${required.join(', ')}`);
    }

    return true;
  }
}
