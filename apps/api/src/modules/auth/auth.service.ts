/**
 * Demo login and `GET /me` (ADR-006).
 *
 * Signing in means being handed the seeded account for a role. There is no
 * password, and SECURITY.md records that as a stated limitation of the demo,
 * not an oversight: the point is that a judge opens the panel without a signup
 * flow, and that the roles and the guard behind them are real even though the
 * identity check is not.
 *
 * The seeded account is *found*, never created. A login that created a missing
 * user would quietly paper over an unseeded database — and then the dashboard
 * would answer with an empty kitchen and nobody would know why.
 */

import { Injectable, NotFoundException } from '@nestjs/common';
import {
  DemoLoginResponseSchema,
  MeResponseSchema,
  type DemoLoginRequest,
  type DemoLoginResponse,
  type MeResponse,
} from '@dapurjaga/shared';

import type { AuthenticatedUser } from '../../common/guards/authenticated-user.js';

import { AuthRepository, type AuthUserRow } from './auth.repository.js';
import { AuthTokenService } from './auth-token.service.js';

@Injectable()
export class AuthService {
  public constructor(
    private readonly users: AuthRepository,
    private readonly tokens: AuthTokenService,
  ) {}

  public async demoLogin(request: DemoLoginRequest, now: Date): Promise<DemoLoginResponse> {
    const user = await this.users.findActiveUserByRole(request.role);
    if (user === null) {
      throw new NotFoundException({
        error: {
          code: 'DEMO_USER_NOT_FOUND',
          message: `Tidak ada pengguna aktif berperan ${request.role}. Jalankan seed dulu.`,
          details: {},
        },
      });
    }

    const minted = this.tokens.mint({ userId: user.id, sppgId: user.sppgId, role: user.role }, now);

    return DemoLoginResponseSchema.parse({
      accessToken: minted.token,
      expiresAt: minted.expiresAt.toISOString(),
      user: toAuthUser(user),
    });
  }

  /**
   * The signed-in user, re-read from the database.
   *
   * Re-read rather than echoed back from the token: the name is not in the
   * token, and a deactivated account must stop being answered for immediately
   * rather than when its token expires twelve hours later.
   */
  public async me(current: AuthenticatedUser): Promise<MeResponse> {
    const user = await this.users.findActiveUserById(current.userId);
    if (user === null) {
      throw new NotFoundException({
        error: {
          code: 'USER_NOT_FOUND',
          message: 'Pengguna pada token ini sudah tidak aktif',
          details: {},
        },
      });
    }

    return MeResponseSchema.parse({ user: toAuthUser(user), sppgName: user.sppgName });
  }
}

function toAuthUser(user: AuthUserRow): { id: string; name: string; role: string; sppgId: string } {
  return { id: user.id, name: user.name, role: user.role, sppgId: user.sppgId };
}
