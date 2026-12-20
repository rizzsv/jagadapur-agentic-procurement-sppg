/**
 * Minting and reading the demo JWT (ADR-006).
 *
 * A pure module: it takes a secret and a clock and returns strings, so the
 * expiry arithmetic and the signature check are unit-tested without a Nest
 * container or a database. HS256 because there is one issuer and one audience
 * and they are the same process; an asymmetric key would add a second thing to
 * distribute for no reader that needs it.
 *
 * What the token carries is deliberately small: who, which kitchen, which role.
 * The kitchen is in here rather than read per request so that `sppgId` can
 * never come from a request body — a dashboard that trusted the body would let
 * any signed-in user read any kitchen's figures by changing one field.
 *
 * It does not carry the user's name or email. A JWT is readable by anyone
 * holding it, it ends up in browser storage and in logs, and the name is one
 * database read away for the only route that shows it (SECURITY.md).
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

import { UserRoleSchema, type UserRole } from '@dapurjaga/shared';
import { z } from 'zod';

/** 12 hours, per ADR-006: long enough for a demo day, short enough to expire. */
export const TOKEN_TTL_SECONDS = 12 * 60 * 60;

export class TokenError extends Error {
  public constructor(
    public readonly code: 'TOKEN_MALFORMED' | 'TOKEN_SIGNATURE_INVALID' | 'TOKEN_EXPIRED',
    message: string,
  ) {
    super(message);
    this.name = 'TokenError';
  }
}

/**
 * The claims, named as JWT names them so an off-the-shelf debugger reads them.
 *
 * `strictObject` would be wrong here and `looseObject` is the point: a token
 * minted by a later version with one more claim should still verify, because
 * refusing it would log everybody out on deploy for a field nobody reads.
 */
const ClaimsSchema = z.looseObject({
  sub: z.string().min(1),
  sppgId: z.string().min(1),
  role: UserRoleSchema,
  iat: z.int().nonnegative(),
  exp: z.int().nonnegative(),
});

export interface TokenClaims {
  sub: string;
  sppgId: string;
  role: UserRole;
  iat: number;
  exp: number;
}

export interface TokenSubject {
  userId: string;
  sppgId: string;
  role: UserRole;
}

function base64Url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function sign(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}

export interface MintedToken {
  token: string;
  /** When it stops working, as the login response reports it. */
  expiresAt: Date;
}

export function mintToken(subject: TokenSubject, secret: string, now: Date): MintedToken {
  const issuedAtSeconds = Math.floor(now.getTime() / 1000);
  const expiresAtSeconds = issuedAtSeconds + TOKEN_TTL_SECONDS;
  const claims: TokenClaims = {
    sub: subject.userId,
    sppgId: subject.sppgId,
    role: subject.role,
    iat: issuedAtSeconds,
    exp: expiresAtSeconds,
  };

  const header = base64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64Url(JSON.stringify(claims));
  const payload = `${header}.${body}`;

  return {
    token: `${payload}.${sign(payload, secret)}`,
    expiresAt: new Date(expiresAtSeconds * 1000),
  };
}

/**
 * Verifies and decodes, or throws `TokenError`.
 *
 * The signature is compared with `timingSafeEqual`, and the length is checked
 * first because that function throws on a length mismatch rather than returning
 * false. Comparing with `===` would leak, byte by byte, how much of a forged
 * signature was right.
 *
 * The algorithm in the header is **not** consulted. It is attacker-controlled,
 * and honouring it is the `alg: none` hole: this verifier only knows HS256, so
 * a token claiming anything else fails the signature check it is actually given.
 */
export function verifyToken(token: string, secret: string, now: Date): TokenClaims {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new TokenError('TOKEN_MALFORMED', 'Token tidak berbentuk JWT');
  }
  const [header, body, signature] = parts as [string, string, string];

  const expected = Buffer.from(sign(`${header}.${body}`, secret), 'base64url');
  const received = Buffer.from(signature, 'base64url');
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) {
    throw new TokenError('TOKEN_SIGNATURE_INVALID', 'Tanda tangan token tidak sah');
  }

  let claims: TokenClaims;
  try {
    claims = ClaimsSchema.parse(JSON.parse(Buffer.from(body, 'base64url').toString('utf8')));
  } catch {
    throw new TokenError('TOKEN_MALFORMED', 'Isi token tidak bisa dibaca');
  }

  // Checked after the signature, never before: an expiry read off an unverified
  // token is a figure the holder of the token chose.
  if (claims.exp * 1000 <= now.getTime()) {
    throw new TokenError('TOKEN_EXPIRED', 'Token sudah kedaluwarsa');
  }

  return claims;
}

/**
 * The bearer token in an `Authorization` header, or null.
 *
 * Header only, no cookie and no query parameter (ADR-006). A query parameter
 * would be the convenient way to authenticate `EventSource`, and it is also how
 * tokens end up in access logs, proxy logs and browser history; the panel uses
 * `fetch` streaming instead, which can set a header (ADR-005).
 */
export function readBearerToken(header: string | undefined): string | null {
  if (header === undefined) {
    return null;
  }
  const match = /^Bearer (.+)$/.exec(header.trim());
  return match?.[1]?.trim() ?? null;
}
