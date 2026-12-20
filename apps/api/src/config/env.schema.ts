import { z } from 'zod';

/**
 * Environment contract (INFRA.md §2). Validated once at boot: a missing or
 * malformed required variable stops the process instead of surfacing as a
 * confusing failure under load.
 *
 * REDIS_URL is deliberately absent. ADR-004 is still open, so nothing here
 * reads Redis; the variable is documented in .env.example only.
 */

/**
 * A browser origin is scheme + host + port and nothing else. `z.url()` alone is
 * too loose for an allowlist: it accepts `localhost:3000`, reading `localhost`
 * as the scheme, which would put a value in the allowlist that no browser ever
 * sends and silently fail to match the real origin.
 */
const originSchema = z.string().refine(
  (value) => {
    let parsed: URL;
    try {
      parsed = new URL(value);
    } catch {
      return false;
    }
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      parsed.hostname.length > 0 &&
      (parsed.pathname === '/' || parsed.pathname === '') &&
      parsed.search === '' &&
      parsed.hash === ''
    );
  },
  { error: 'Origin harus berupa http(s)://host[:port] tanpa path' },
);

const commaSeparatedOrigins = z
  .string()
  .min(1, 'CORS_ORIGINS tidak boleh kosong')
  .transform((value) =>
    value
      .split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0),
  )
  .pipe(z.array(originSchema).min(1, 'CORS_ORIGINS harus memuat minimal satu origin'));

export const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65_535).default(8080),

    /** Neon pooled connection, used by the application. */
    DATABASE_URL: z.string().min(1).startsWith('postgres'),
    /** Neon direct connection, used by migrations only (DATA.md §6). */
    DIRECT_DATABASE_URL: z.string().startsWith('postgres').optional(),

    CORS_ORIGINS: commaSeparatedOrigins,

    /** Enables /demo/* and /mock/* (BACKEND.md §2.10). Off unless asked for. */
    DEMO_MODE: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),

    /**
     * Share of mock payments that fail for no particular reason, 0 to 1
     * (BACKEND.md §4). Zero by default: a demo nobody configured must never
     * show a surprise failure, and the scenario supplier is what demonstrates
     * the failure path on purpose. Scenario failures ignore this value.
     */
    MOCK_PAYMENT_FAILURE_RATE: z.coerce.number().min(0).max(1).default(0),

    AGENT_MODE: z.enum(['live', 'replay', 'manual']).default('live'),
    /**
     * The two limits that stop a runaway agent (AI_AGENT.md §2). Configurable
     * because a demo on a slow network wants them raised and a judge's laptop
     * wants them lowered, and because a limit nobody can change is a limit
     * somebody comments out.
     */
    AGENT_MAX_TOOL_CALLS: z.coerce.number().int().min(1).max(200).default(40),
    AGENT_MAX_RUN_SECONDS: z.coerce.number().int().min(10).max(1_800).default(300),
    GEMINI_MODEL: z.string().min(1).default('gemini-3.8-flash'),
    GEMINI_FALLBACK_MODEL: z.string().min(1).default('gemini-3.5-flash-lite'),
    GEMINI_API_KEY: z.string().min(1).optional(),

    /** At least 32 bytes of randomness (INFRA.md §2). */
    JWT_SECRET: z.string().min(32).optional(),

    /** Commit the image was built from, reported by /health (INFRA.md §7). */
    COMMIT_SHA: z.string().min(1).default('unknown'),

    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  })
  .superRefine((env, ctx) => {
    // Secrets that phase 1 does not use yet, but that production must never
    // run without once auth and the agent land.
    if (env.NODE_ENV !== 'production') {
      return;
    }
    if (env.JWT_SECRET === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['JWT_SECRET'],
        message: 'JWT_SECRET wajib di production',
      });
    }
    if (env.AGENT_MODE === 'live' && env.GEMINI_API_KEY === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['GEMINI_API_KEY'],
        message: 'GEMINI_API_KEY wajib saat AGENT_MODE=live',
      });
    }
  });

export type Env = z.infer<typeof EnvSchema>;

/**
 * Parses the environment, or throws with every problem listed at once.
 * Values are never echoed back: the message names the variable, not its
 * content (SECURITY.md §3.7).
 */
export function parseEnv(source: NodeJS.ProcessEnv): Env {
  const result = EnvSchema.safeParse(source);
  if (result.success) {
    return result.data;
  }

  const problems = result.error.issues
    .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('\n');
  throw new Error(`Konfigurasi environment tidak sah:\n${problems}`);
}
