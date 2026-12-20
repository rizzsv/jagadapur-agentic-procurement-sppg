/**
 * Re-checks the token's claims against the database (SECURITY.md).
 *
 * A token lives twelve hours (ADR-006) and carries the role it was minted with,
 * so deactivating an account or changing somebody's role has no effect until
 * their token expires. For reading, that window is the accepted cost of
 * stateless tokens and the reason they are cheap. For a route that *acts* it is
 * not: `POST /agent-runs` sets the agent loose on a period, and twelve hours is
 * a long time to be unable to stop somebody.
 *
 * Applied per route with `@UseGuards(ActiveUserGuard)` rather than globally, so
 * the cost — one query — is paid where it buys something. Globally it would be
 * a query on every request, every SSE connection included, to close a window
 * that only matters where something is started. As more privileged writes
 * arrive (T-38's approvals), they add this guard rather than copying the check.
 *
 * It answers 401 and not 403: an account that has been deactivated has no valid
 * session at all, so "sign in again" is the right instruction even though it
 * will not succeed. 403 would say the account is fine but lacks permission,
 * which is the opposite of what happened.
 */

import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';

import { AuthRepository } from '../../modules/auth/auth.repository.js';

import type { AuthenticatedUser } from './authenticated-user.js';

@Injectable()
export class ActiveUserGuard implements CanActivate {
  public constructor(private readonly users: AuthRepository) {}

  public async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request & { user?: AuthenticatedUser }>();
    const claimed = request.user;
    if (claimed === undefined) {
      throw new UnauthorizedException('Butuh token yang sah di header Authorization');
    }

    const current = await this.users.findActiveUserById(claimed.userId);
    // Role and kitchen compared too, not just existence: a demoted user still
    // holds a token that says they are a finance supervisor, and the role check
    // downstream reads the token.
    if (current?.role !== claimed.role || current.sppgId !== claimed.sppgId) {
      throw new UnauthorizedException('Token ini tidak lagi berlaku untuk pengguna tersebut');
    }

    return true;
  }
}
