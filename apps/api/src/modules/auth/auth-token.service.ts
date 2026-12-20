/**
 * Minting and checking tokens, as the guard and the login route use them.
 *
 * Thin on purpose: the arithmetic and the signature live in `domain/token.ts`,
 * which has no Nest in it and is unit-tested directly. This class is where the
 * secret and the clock come from, and nothing else.
 */

import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';

import { ConfigService } from '../../config/config.service.js';
import type { AuthenticatedUser } from '../../common/guards/authenticated-user.js';

import {
  mintToken,
  readBearerToken,
  verifyToken,
  type MintedToken,
  type TokenSubject,
} from './domain/token.js';

@Injectable()
export class AuthTokenService implements OnApplicationBootstrap {
  private readonly logger = new Logger(AuthTokenService.name);

  public constructor(private readonly config: ConfigService) {}

  /**
   * Says out loud, once, that the development key is in use.
   *
   * A weak default that nobody mentions is exactly how one reaches production.
   * `parseEnv` already makes that impossible for `NODE_ENV=production`, so this
   * is the second fence and the one a developer actually reads.
   */
  public onApplicationBootstrap(): void {
    if (this.config.usesInsecureJwtSecret) {
      this.logger.warn(
        'JWT_SECRET kosong: memakai kunci pengembangan yang BUKAN rahasia. ' +
          'Jangan sekali-kali dipakai di luar mesin sendiri; production menolak start tanpa JWT_SECRET.',
      );
    }
  }

  public mint(subject: TokenSubject, now: Date): MintedToken {
    return mintToken(subject, this.config.jwtSecret, now);
  }

  /**
   * Who the request is, or null if it cannot be established.
   *
   * Null rather than a thrown error with a reason, because the guard answers
   * every failure the same way: telling the caller whether a token was expired
   * or forged tells an attacker whether a token they hold was ever valid.
   * The reason is logged at debug level for whoever is debugging a panel.
   */
  public authenticate(authorizationHeader: string | undefined): AuthenticatedUser | null {
    const token = readBearerToken(authorizationHeader);
    if (token === null) {
      return null;
    }

    try {
      const claims = verifyToken(token, this.config.jwtSecret, new Date());
      return { userId: claims.sub, sppgId: claims.sppgId, role: claims.role };
    } catch (error) {
      this.logger.debug(
        `Token ditolak: ${error instanceof Error ? error.message : 'sebab tidak diketahui'}`,
      );
      return null;
    }
  }
}
