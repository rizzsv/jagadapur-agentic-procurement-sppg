import { describe, expect, it } from '@jest/globals';

import { INSECURE_DEV_JWT_SECRET, parseEnv } from './env.schema.js';

/**
 * DoD for the foundation milestone: the API must refuse to start when a
 * required variable is missing. These tests are what make that claim checkable.
 */

const validEnv = {
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/dapurjaga',
  WEB_ORIGINS: 'http://localhost:3000',
} as const;

describe('parseEnv', () => {
  it('should apply defaults when only the required variables are set', () => {
    const env = parseEnv({ ...validEnv });
    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(8080);
    expect(env.DEMO_MODE).toBe(false);
    expect(env.AGENT_MODE).toBe('live');
    expect(env.LOG_LEVEL).toBe('info');
    expect(env.COMMIT_SHA).toBe('unknown');
  });

  it('should throw when DATABASE_URL is missing', () => {
    expect(() => parseEnv({ WEB_ORIGINS: 'http://localhost:3000' })).toThrow(/DATABASE_URL/);
  });

  it('should throw when DATABASE_URL is empty', () => {
    expect(() => parseEnv({ ...validEnv, DATABASE_URL: '' })).toThrow(/DATABASE_URL/);
  });

  it('should throw when DATABASE_URL is not a postgres URL', () => {
    expect(() => parseEnv({ ...validEnv, DATABASE_URL: 'mysql://localhost/db' })).toThrow(
      /DATABASE_URL/,
    );
  });

  it('should default WEB_ORIGINS to the local web app', () => {
    // It gained a default with KAN-31, so that `pnpm dev` and the web app work
    // with no setup. It is still never `*`: the panel sends `Authorization`,
    // and a wildcard origin on an API that reads a bearer token invites any
    // page to spend a token it was handed.
    expect(parseEnv({ DATABASE_URL: validEnv.DATABASE_URL }).WEB_ORIGINS).toEqual([
      'http://localhost:3000',
    ]);
  });

  it('should still reject a WEB_ORIGINS that is set but malformed', () => {
    // A default is a convenience for the unset case, not permission to accept
    // a value that no browser will ever match.
    expect(() => parseEnv({ ...validEnv, WEB_ORIGINS: 'localhost:3000' })).toThrow(/WEB_ORIGINS/);
  });

  it('should list every problem at once rather than only the first', () => {
    try {
      parseEnv({ WEB_ORIGINS: 'localhost:3000' });
      throw new Error('parseEnv should have thrown');
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toContain('DATABASE_URL');
      expect(message).toContain('WEB_ORIGINS');
    }
  });

  it('should never echo a secret back in the error message', () => {
    const secret = 'postgresql://user:hunter2@localhost:5432/db';
    try {
      parseEnv({ ...validEnv, DATABASE_URL: secret, PORT: 'not-a-port' });
      throw new Error('parseEnv should have thrown');
    } catch (error) {
      expect((error as Error).message).not.toContain('hunter2');
    }
  });

  it('should split WEB_ORIGINS on commas and trim each entry', () => {
    const env = parseEnv({
      ...validEnv,
      WEB_ORIGINS: 'http://localhost:3000, https://dapurjaga.vercel.app',
    });
    expect(env.WEB_ORIGINS).toEqual(['http://localhost:3000', 'https://dapurjaga.vercel.app']);
  });

  it('should reject a CORS origin that is not a URL', () => {
    expect(() => parseEnv({ ...validEnv, WEB_ORIGINS: 'localhost:3000' })).toThrow(/WEB_ORIGINS/);
  });

  it('should coerce PORT to a number', () => {
    expect(parseEnv({ ...validEnv, PORT: '3001' }).PORT).toBe(3001);
  });

  it('should reject a PORT outside the valid range', () => {
    expect(() => parseEnv({ ...validEnv, PORT: '70000' })).toThrow(/PORT/);
  });

  it('should treat DEMO_MODE as a boolean', () => {
    expect(parseEnv({ ...validEnv, DEMO_MODE: 'true' }).DEMO_MODE).toBe(true);
    expect(parseEnv({ ...validEnv, DEMO_MODE: 'false' }).DEMO_MODE).toBe(false);
  });

  it('should default the mock payment failure rate to zero', () => {
    expect(parseEnv(validEnv).MOCK_PAYMENT_FAILURE_RATE).toBe(0);
  });

  it('should refuse a mock payment failure rate outside 0 to 1', () => {
    expect(() => parseEnv({ ...validEnv, MOCK_PAYMENT_FAILURE_RATE: '1.5' })).toThrow(
      /MOCK_PAYMENT_FAILURE_RATE/,
    );
    expect(() => parseEnv({ ...validEnv, MOCK_PAYMENT_FAILURE_RATE: '-0.1' })).toThrow(
      /MOCK_PAYMENT_FAILURE_RATE/,
    );
    expect(() => parseEnv({ ...validEnv, MOCK_PAYMENT_FAILURE_RATE: 'banyak' })).toThrow(
      /MOCK_PAYMENT_FAILURE_RATE/,
    );
    expect(
      parseEnv({ ...validEnv, MOCK_PAYMENT_FAILURE_RATE: '0.25' }).MOCK_PAYMENT_FAILURE_RATE,
    ).toBe(0.25);
  });

  it('should reject a DEMO_MODE value that is neither true nor false', () => {
    expect(() => parseEnv({ ...validEnv, DEMO_MODE: 'yes' })).toThrow(/DEMO_MODE/);
  });

  it('should reject an unknown AGENT_MODE', () => {
    expect(() => parseEnv({ ...validEnv, AGENT_MODE: 'turbo' })).toThrow(/AGENT_MODE/);
  });

  it('should default DEMO_ENDPOINTS to off', () => {
    // A route that replays a recording as though it were a live agent run is
    // off unless somebody asks for it, and absent rather than forbidden when
    // off: a 403 confirms the route exists.
    expect(parseEnv({ ...validEnv }).DEMO_ENDPOINTS).toBe(false);
  });

  it('should read DEMO_ENDPOINTS=true as on and nothing else as on', () => {
    expect(parseEnv({ ...validEnv, DEMO_ENDPOINTS: 'true' }).DEMO_ENDPOINTS).toBe(true);
    expect(parseEnv({ ...validEnv, DEMO_ENDPOINTS: 'false' }).DEMO_ENDPOINTS).toBe(false);
    expect(() => parseEnv({ ...validEnv, DEMO_ENDPOINTS: 'yes' })).toThrow(/DEMO_ENDPOINTS/);
  });

  it('should leave DEMO_AS_OF unset by default', () => {
    expect(parseEnv({ ...validEnv }).DEMO_AS_OF).toBeUndefined();
  });

  it('should accept DEMO_AS_OF as a date and refuse a timestamp', () => {
    // It answers "which day is it". An hour in it would raise a timezone
    // question the answer does not depend on.
    expect(parseEnv({ ...validEnv, DEMO_AS_OF: '2027-01-03' }).DEMO_AS_OF).toBe('2027-01-03');
    expect(() => parseEnv({ ...validEnv, DEMO_AS_OF: '2027-01-03T00:00:00Z' })).toThrow(
      /DEMO_AS_OF/,
    );
    expect(() => parseEnv({ ...validEnv, DEMO_AS_OF: '3 Januari 2027' })).toThrow(/DEMO_AS_OF/);
    // The right shape, and still not a day anybody has.
    expect(() => parseEnv({ ...validEnv, DEMO_AS_OF: '2027-02-30' })).toThrow(/DEMO_AS_OF/);
  });

  it('should read an empty DEMO_AS_OF, as .env.example ships it, as unset', () => {
    expect(parseEnv({ ...validEnv, DEMO_AS_OF: '' }).DEMO_AS_OF).toBeUndefined();
  });

  it('should reject a JWT_SECRET shorter than 32 characters', () => {
    expect(() => parseEnv({ ...validEnv, JWT_SECRET: 'short' })).toThrow(/JWT_SECRET/);
  });

  it('should budget input tokens below the free tier quota when nothing is set', () => {
    expect(parseEnv(validEnv).GEMINI_INPUT_TPM_BUDGET).toBe(200_000);
    expect(
      parseEnv({ ...validEnv, GEMINI_INPUT_TPM_BUDGET: '90000' }).GEMINI_INPUT_TPM_BUDGET,
    ).toBe(90_000);
    expect(() => parseEnv({ ...validEnv, GEMINI_INPUT_TPM_BUDGET: '0' })).toThrow(
      /GEMINI_INPUT_TPM_BUDGET/,
    );
  });

  it('should allow JWT_SECRET and GEMINI_API_KEY to be absent outside production', () => {
    const env = parseEnv({ ...validEnv, NODE_ENV: 'development' });
    expect(env.JWT_SECRET).toBeUndefined();
    expect(env.GEMINI_API_KEY).toBeUndefined();
  });

  it('should require JWT_SECRET in production', () => {
    expect(() =>
      parseEnv({
        ...validEnv,
        NODE_ENV: 'production',
        AGENT_MODE: 'manual',
        GEMINI_API_KEY: undefined,
      }),
    ).toThrow(/JWT_SECRET/);
  });

  it('should require GEMINI_API_KEY in production when the agent runs live', () => {
    expect(() =>
      parseEnv({
        ...validEnv,
        NODE_ENV: 'production',
        AGENT_MODE: 'live',
        JWT_SECRET: 'a'.repeat(32),
      }),
    ).toThrow(/GEMINI_API_KEY/);
  });

  it('should not require GEMINI_API_KEY in production when the agent replays', () => {
    const env = parseEnv({
      ...validEnv,
      NODE_ENV: 'production',
      AGENT_MODE: 'replay',
      JWT_SECRET: 'a'.repeat(32),
    });
    expect(env.AGENT_MODE).toBe('replay');
  });

  it('should read an empty optional variable as unset, the way .env.example ships it', () => {
    const env = parseEnv({ ...validEnv, GEMINI_API_KEY: '', REPLAY_SOURCE_RUN_ID: '' });
    expect(env.GEMINI_API_KEY).toBeUndefined();
    expect(env.REPLAY_SOURCE_RUN_ID).toBeUndefined();
    expect(parseEnv({ ...validEnv, REPLAY_SOURCE_RUN_ID: 'run-1' }).REPLAY_SOURCE_RUN_ID).toBe(
      'run-1',
    );
  });

  it('should ignore REDIS_URL, which no code reads while ADR-004 is open', () => {
    const env = parseEnv({ ...validEnv, REDIS_URL: 'redis://localhost:6379' });
    expect(env).not.toHaveProperty('REDIS_URL');
  });

  it('should limit runs and logins when nothing is set', () => {
    expect(parseEnv(validEnv)).toMatchObject({
      AGENT_MAX_CONCURRENT_RUNS: 2,
      AGENT_MAX_NEW_RUNS: 10,
      AGENT_MAX_NEW_RUNS_PER_IP: 4,
      AGENT_NEW_RUNS_WINDOW_MINUTES: 360,
      DEMO_LOGIN_MAX_PER_MINUTE: 30,
      TRUST_PROXY_HOPS: 0,
    });
  });

  it.each([
    ['AGENT_MAX_CONCURRENT_RUNS', '0'],
    ['AGENT_MAX_NEW_RUNS', '-1'],
    ['GEMINI_RPM_BUDGET', '0'],
    ['AGENT_MAX_NEW_RUNS_PER_IP', '0'],
    ['AGENT_NEW_RUNS_WINDOW_MINUTES', '1441'],
    ['DEMO_LOGIN_MAX_PER_MINUTE', 'banyak'],
    ['TRUST_PROXY_HOPS', 'true'],
  ])('should refuse %s=%s, which would switch the limit off', (name, value) => {
    expect(() => parseEnv({ ...validEnv, [name]: value })).toThrow(new RegExp(name, 'u'));
  });

  describe('teks contoh di production', () => {
    const production = {
      ...validEnv,
      NODE_ENV: 'production',
      JWT_SECRET: 'a'.repeat(32),
      GEMINI_API_KEY: 'kunci-uji',
    };

    it('should start with real values', () => {
      expect(parseEnv(production).NODE_ENV).toBe('production');
    });

    it.each([
      ['WEB_ORIGINS', '<nilai lama CORS_ORIGINS>'],
      ['JWT_SECRET', INSECURE_DEV_JWT_SECRET],
      ['JWT_SECRET', 'PLACEHOLDER_JWT_SECRET_YANG_CUKUP_PANJANG'],
      ['GEMINI_API_KEY', 'GANTI_DENGAN_KUNCI_GEMINI'],
    ])('should refuse %s left as %s, without repeating it', (name, value) => {
      const start = (): unknown => parseEnv({ ...production, [name]: value });

      expect(start).toThrow(new RegExp(name, 'u'));
      expect(start).not.toThrow(value);
    });
  });
});
