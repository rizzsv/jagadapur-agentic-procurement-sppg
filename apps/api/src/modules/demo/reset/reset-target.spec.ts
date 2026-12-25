import { describe, expect, it } from '@jest/globals';

import { readResetTarget, withoutCredentials } from './reset-target.js';

const DIRECT_HOST = 'ep-langsung-123.ap-southeast-1.aws.neon.tech';
const DIRECT = `postgresql://pemilik:kata-sandi@${DIRECT_HOST}/dapur?sslmode=require`;
const POOLED = 'postgresql://pemilik:kata-sandi@ep-lain-456-pooler.neon.tech/dapur';

/** The refusal, so its sentence can be read. */
function refusalOf(env: NodeJS.ProcessEnv): string {
  try {
    readResetTarget(env);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('Reset seharusnya ditolak');
}

describe('readResetTarget', () => {
  it('should aim where Prisma aims: the direct URL before the pooled one', () => {
    const target = readResetTarget({
      DIRECT_DATABASE_URL: DIRECT,
      DATABASE_URL: POOLED,
      DEMO_RESET_CONFIRM: DIRECT_HOST,
    });

    expect(target).toEqual({ host: DIRECT_HOST, databaseUrl: DIRECT });
  });

  it('should fall back to DATABASE_URL', () => {
    const target = readResetTarget({
      DATABASE_URL: 'postgresql://a:b@localhost:5432/dapur',
      DEMO_RESET_CONFIRM: 'localhost',
    });

    expect(target.host).toBe('localhost');
  });

  it.each([
    ['is missing', undefined],
    ['is empty', ''],
    ['names the pooled host of the other URL', 'ep-lain-456-pooler.neon.tech'],
    ['is only the start of the host', 'ep-langsung-123'],
  ])('should refuse when DEMO_RESET_CONFIRM %s, naming the host', (_case, confirm) => {
    const message = refusalOf({
      DIRECT_DATABASE_URL: DIRECT,
      DATABASE_URL: POOLED,
      ...(confirm === undefined ? {} : { DEMO_RESET_CONFIRM: confirm }),
    });

    expect(message).toContain(DIRECT_HOST);
    expect(message).not.toContain('kata-sandi');
  });

  it('should refuse without a database URL', () => {
    expect(refusalOf({ DEMO_RESET_CONFIRM: 'localhost' })).toContain('DATABASE_URL');
  });

  it('should refuse an unreadable URL without repeating it', () => {
    const message = refusalOf({ DATABASE_URL: 'kata-sandi', DEMO_RESET_CONFIRM: 'kata-sandi' });

    expect(message).not.toContain('kata-sandi');
  });
});

describe('withoutCredentials', () => {
  it('should strip the URL and the password from a driver error', () => {
    const message = withoutCredentials(`gagal ke ${DIRECT} (kata-sandi)`, DIRECT);

    expect(message).not.toContain('kata-sandi');
    expect(message).toContain('gagal ke');
  });
});
