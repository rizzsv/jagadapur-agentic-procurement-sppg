import { describe, expect, it } from '@jest/globals';

import { parseEnv } from './env.schema.js';

/**
 * DoD for the foundation milestone: the API must refuse to start when a
 * required variable is missing. These tests are what make that claim checkable.
 */

const validEnv = {
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/dapurjaga',
  CORS_ORIGINS: 'http://localhost:3000',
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
    expect(() => parseEnv({ CORS_ORIGINS: 'http://localhost:3000' })).toThrow(/DATABASE_URL/);
  });

  it('should throw when DATABASE_URL is empty', () => {
    expect(() => parseEnv({ ...validEnv, DATABASE_URL: '' })).toThrow(/DATABASE_URL/);
  });

  it('should throw when DATABASE_URL is not a postgres URL', () => {
    expect(() => parseEnv({ ...validEnv, DATABASE_URL: 'mysql://localhost/db' })).toThrow(
      /DATABASE_URL/,
    );
  });

  it('should throw when CORS_ORIGINS is missing', () => {
    expect(() => parseEnv({ DATABASE_URL: validEnv.DATABASE_URL })).toThrow(/CORS_ORIGINS/);
  });

  it('should list every problem at once rather than only the first', () => {
    try {
      parseEnv({});
      throw new Error('parseEnv should have thrown');
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toContain('DATABASE_URL');
      expect(message).toContain('CORS_ORIGINS');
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

  it('should split CORS_ORIGINS on commas and trim each entry', () => {
    const env = parseEnv({
      ...validEnv,
      CORS_ORIGINS: 'http://localhost:3000, https://dapurjaga.vercel.app',
    });
    expect(env.CORS_ORIGINS).toEqual(['http://localhost:3000', 'https://dapurjaga.vercel.app']);
  });

  it('should reject a CORS origin that is not a URL', () => {
    expect(() => parseEnv({ ...validEnv, CORS_ORIGINS: 'localhost:3000' })).toThrow(/CORS_ORIGINS/);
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

  it('should reject a JWT_SECRET shorter than 32 characters', () => {
    expect(() => parseEnv({ ...validEnv, JWT_SECRET: 'short' })).toThrow(/JWT_SECRET/);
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

  it('should ignore REDIS_URL, which no code reads while ADR-004 is open', () => {
    const env = parseEnv({ ...validEnv, REDIS_URL: 'redis://localhost:6379' });
    expect(env).not.toHaveProperty('REDIS_URL');
  });
});
