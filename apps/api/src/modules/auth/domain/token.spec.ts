import { createHmac } from 'node:crypto';

import { describe, expect, it } from '@jest/globals';

import {
  TOKEN_TTL_SECONDS,
  TokenError,
  mintToken,
  readBearerToken,
  verifyToken,
  type TokenSubject,
} from './token.js';

const SECRET = 'rahasia-uji-yang-panjangnya-lebih-dari-tiga-puluh-dua';
const OTHER_SECRET = 'rahasia-lain-yang-juga-panjangnya-lebih-dari-tiga-dua';
const NOW = new Date('2026-12-20T07:00:00.000Z');

const SUBJECT: TokenSubject = {
  userId: 'user-rina',
  sppgId: 'sppg-melati',
  role: 'PENGAWAS_KEUANGAN',
};

describe('mintToken', () => {
  it('should round-trip the subject through verification', () => {
    const { token } = mintToken(SUBJECT, SECRET, NOW);
    const claims = verifyToken(token, SECRET, NOW);

    expect(claims.sub).toBe('user-rina');
    expect(claims.sppgId).toBe('sppg-melati');
    expect(claims.role).toBe('PENGAWAS_KEUANGAN');
  });

  it('should expire twelve hours after it was issued', () => {
    const { token, expiresAt } = mintToken(SUBJECT, SECRET, NOW);

    expect(expiresAt.toISOString()).toBe('2026-12-20T19:00:00.000Z');
    expect(verifyToken(token, SECRET, NOW).exp - verifyToken(token, SECRET, NOW).iat).toBe(
      TOKEN_TTL_SECONDS,
    );
  });

  it('should carry neither name nor email', () => {
    // A JWT is readable by whoever holds it and ends up in browser storage.
    // Only the three identifiers the guard needs belong in it (SECURITY.md).
    const { token } = mintToken(SUBJECT, SECRET, NOW);
    const body = JSON.parse(
      Buffer.from(token.split('.')[1]!, 'base64url').toString('utf8'),
    ) as Record<string, unknown>;

    expect(Object.keys(body).sort()).toStrictEqual(['exp', 'iat', 'role', 'sppgId', 'sub']);
  });

  it('should announce HS256 in its header', () => {
    const { token } = mintToken(SUBJECT, SECRET, NOW);
    const header = JSON.parse(
      Buffer.from(token.split('.')[0]!, 'base64url').toString('utf8'),
    ) as Record<string, unknown>;

    expect(header).toStrictEqual({ alg: 'HS256', typ: 'JWT' });
  });
});

describe('verifyToken', () => {
  it('should refuse a token signed with another secret', () => {
    const { token } = mintToken(SUBJECT, OTHER_SECRET, NOW);

    expect(() => verifyToken(token, SECRET, NOW)).toThrow(TokenError);
    expect(() => verifyToken(token, SECRET, NOW)).toThrow(/tanda tangan/i);
  });

  it('should refuse a token whose claims were edited after signing', () => {
    // The attack this exists for: take a MITRA token, rewrite the role, and
    // expect `POST /agent-runs` to accept it.
    const { token } = mintToken({ ...SUBJECT, role: 'MITRA' }, SECRET, NOW);
    const [header, body, signature] = token.split('.') as [string, string, string];
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
    claims.role = 'PENGAWAS_KEUANGAN';
    const forged = `${header}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.${signature}`;

    expect(() => verifyToken(forged, SECRET, NOW)).toThrow(/tanda tangan/i);
  });

  it('should refuse a token that claims no algorithm', () => {
    // `alg: none` only works on a verifier that reads the header to decide how
    // to check. This one only knows HS256, so the forged token simply fails the
    // check it is given.
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const body = Buffer.from(
      JSON.stringify({
        sub: 'user-rina',
        sppgId: 'sppg-melati',
        role: 'PENGAWAS_KEUANGAN',
        iat: 0,
        exp: 99_999_999_999,
      }),
    ).toString('base64url');

    expect(() => verifyToken(`${header}.${body}.`, SECRET, NOW)).toThrow(TokenError);
  });

  it('should refuse a token one second after it expires', () => {
    const { token, expiresAt } = mintToken(SUBJECT, SECRET, NOW);

    expect(() => verifyToken(token, SECRET, new Date(expiresAt.getTime() + 1_000))).toThrow(
      /kedaluwarsa/i,
    );
  });

  it('should still accept a token one second before it expires', () => {
    const { token, expiresAt } = mintToken(SUBJECT, SECRET, NOW);

    expect(verifyToken(token, SECRET, new Date(expiresAt.getTime() - 1_000)).sub).toBe('user-rina');
  });

  it('should refuse a token that is not three parts', () => {
    expect(() => verifyToken('bukan.jwt', SECRET, NOW)).toThrow(/berbentuk JWT/i);
  });

  it('should refuse a token whose role is not one this system knows', () => {
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const body = Buffer.from(
      JSON.stringify({ sub: 'x', sppgId: 'y', role: 'SUPERADMIN', iat: 0, exp: 99_999_999_999 }),
    ).toString('base64url');
    const { token } = mintToken(SUBJECT, SECRET, NOW);
    // Sign the forged body properly, so only the claim check can reject it.
    const signed = `${header}.${body}`;
    const signature = token.split('.')[2]!;

    expect(() => verifyToken(`${signed}.${signature}`, SECRET, NOW)).toThrow(TokenError);
  });

  it('should accept a token carrying a claim this version does not read', () => {
    // A later version may add a claim. Refusing it would log everybody out on
    // deploy over a field nobody reads.
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const body = Buffer.from(
      JSON.stringify({
        sub: 'user-rina',
        sppgId: 'sppg-melati',
        role: 'KEPALA_SPPG',
        iat: 1,
        exp: 99_999_999_999,
        periodId: 'periode-kelak',
      }),
    ).toString('base64url');
    const payload = `${header}.${body}`;
    const signature = createHmac('sha256', SECRET).update(payload).digest('base64url');

    expect(verifyToken(`${payload}.${signature}`, SECRET, NOW).role).toBe('KEPALA_SPPG');
  });
});

describe('readBearerToken', () => {
  it('should read the token out of a Bearer header', () => {
    expect(readBearerToken('Bearer abc.def.ghi')).toBe('abc.def.ghi');
  });

  it('should ignore surrounding whitespace', () => {
    expect(readBearerToken('  Bearer   abc.def.ghi  ')).toBe('abc.def.ghi');
  });

  it('should return null for a missing header', () => {
    expect(readBearerToken(undefined)).toBeNull();
  });

  it('should return null for a scheme that is not Bearer', () => {
    // Basic auth is not a near miss worth helping along: accepting it would be
    // accepting a password where this system has none.
    expect(readBearerToken('Basic cmluYTpyYWhhc2lh')).toBeNull();
  });

  it('should return null for Bearer with nothing after it', () => {
    expect(readBearerToken('Bearer ')).toBeNull();
  });
});
