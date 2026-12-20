/**
 * The three decorators the guards read (BACKEND.md §3).
 *
 * Metadata keys rather than strings scattered through the guards, because a
 * typo in `'isPublic'` at one of the two ends is a route that silently stops
 * being public — or silently becomes it. Exported constants make that a
 * compile error instead.
 */

import { SetMetadata, createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { UserRole } from '@dapurjaga/shared';
import type { Request } from 'express';

import type { AuthenticatedUser } from '../guards/authenticated-user.js';

export const IS_PUBLIC_KEY = 'dapurjaga:isPublic';

/**
 * Marks a route as reachable without a token.
 *
 * Opt-out rather than opt-in, so a new route is protected by default. A route
 * that forgot `@Public()` fails loudly on the first request; a route that
 * forgot `@Auth()` under the opposite default would ship open and say nothing.
 */
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(IS_PUBLIC_KEY, true);

export const ROLES_KEY = 'dapurjaga:roles';

/**
 * Restricts a route to the roles named.
 *
 * Absent means "any signed-in user", not "anyone": the JWT guard has already
 * run by then. Reading, including the dashboard and the audit trail, is open to
 * all three roles on purpose — the trail is only a control if the people it
 * describes can read it.
 */
export const Roles = (...roles: readonly UserRole[]): MethodDecorator & ClassDecorator =>
  SetMetadata(ROLES_KEY, roles);

/**
 * The signed-in user, from the token.
 *
 * A parameter decorator so a controller never reaches into `request.user`, and
 * so no handler can take a user id from the body by accident. `sppgId` in
 * particular exists only here: taking it from a request would let any signed-in
 * user read another kitchen's figures by changing one field.
 */
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticatedUser => {
    const request = context.switchToHttp().getRequest<Request & { user?: AuthenticatedUser }>();
    if (request.user === undefined) {
      // Unreachable through the guard, and thrown rather than returned as
      // `undefined` so that a route mistakenly marked `@Public()` while reading
      // `@CurrentUser()` fails instead of handing the handler nothing.
      throw new Error('CurrentUser dipakai di route tanpa JwtAuthGuard');
    }
    return request.user;
  },
);
