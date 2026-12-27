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
  .min(1, 'WEB_ORIGINS tidak boleh kosong')
  .transform((value) =>
    value
      .split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0),
  )
  .pipe(z.array(originSchema).min(1, 'WEB_ORIGINS harus memuat minimal satu origin'));

/** Reads `NAME=`, as `.env.example` ships it, as a variable nobody set. */
function unsetWhenEmpty<T extends z.ZodType>(schema: T) {
  return z.preprocess((value) => (value === '' ? undefined : value), schema);
}

/** Text a setup guide told somebody to replace. Only its start, so no real key matches. */
function isPlaceholder(value: string | undefined): boolean {
  return value !== undefined && /^(?:<|placeholder|ganti|isi_)/iu.test(value);
}

const optionalText = unsetWhenEmpty(z.string().min(1).optional());

/**
 * The development JWT secret, which is not a secret and says so.
 *
 * It exists so `pnpm dev` and the web app work with no setup, which is the
 * whole point of the demo login. Production refuses to start without a real
 * one, and the API logs a warning naming this value at boot wherever it is in
 * use: a weak key that nobody mentions is how a demo default reaches
 * production. It is committed deliberately, so `git grep` finds it and nobody
 * mistakes it for a leak (SECURITY.md).
 */
/** What `pnpm dev` serves the web app on, and the only default origin. */
export const DEV_WEB_ORIGIN = 'http://localhost:3000';

export const INSECURE_DEV_JWT_SECRET =
  'dapurjaga-dev-secret-bukan-rahasia-jangan-dipakai-di-produksi';

export const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65_535).default(8080),

    /** Neon pooled connection, used by the application. */
    DATABASE_URL: z.string().min(1).startsWith('postgres'),
    /** Neon direct connection, used by migrations only (DATA.md §6). */
    DIRECT_DATABASE_URL: z.string().startsWith('postgres').optional(),

    /**
     * Browser origins allowed to call this API, comma separated.
     *
     * Never `*`: the panel sends `Authorization`, and a wildcard origin on an
     * API that reads a bearer token invites any page to spend a token it was
     * handed. The default covers `pnpm dev` and nothing else.
     */
    WEB_ORIGINS: z.string().default(DEV_WEB_ORIGIN).pipe(commaSeparatedOrigins),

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

    /**
     * How many runs may start and work. Anybody may start one and all of them
     * share one daily Gemini quota, so ten per window for all visitors together
     * spread it over the day (INFRA.md §8, `run-admission.ts`), and four per
     * address keep one visitor from using up all ten.
     */
    AGENT_MAX_CONCURRENT_RUNS: z.coerce.number().int().min(1).max(20).default(2),
    AGENT_MAX_NEW_RUNS: z.coerce.number().int().min(1).max(500).default(10),
    AGENT_MAX_NEW_RUNS_PER_IP: z.coerce.number().int().min(1).max(500).default(4),
    AGENT_NEW_RUNS_WINDOW_MINUTES: z.coerce.number().int().min(1).max(1_440).default(360),
    GEMINI_MODEL: z.string().min(1).default('gemini-3.8-flash'),
    GEMINI_FALLBACK_MODEL: z.string().min(1).default('gemini-3.5-flash-lite'),
    /** Needed in `live` only: the other modes never build a Gemini client. */
    GEMINI_API_KEY: optionalText,
    /**
     * The recorded run `AGENT_MODE=replay` plays back (KAN-43). Empty means the
     * kitchen's latest live run that reached G1.
     */
    REPLAY_SOURCE_RUN_ID: optionalText,

    /**
     * How long the model may think before answering (KAN-21).
     *
     * The first live run spent 163 seconds on the planning turn alone, for
     * 1.776 input tokens and 318 output tokens, and the run was stopped by its
     * own five-minute limit after two tool calls. Nothing was wrong with the
     * prompt: the model was thinking, and gemini-3's default thinking budget is
     * dynamic, which means "as long as it likes".
     *
     * `low` by default, because the PRD asks for menu→G1 inside five minutes
     * and a run has eight turns to make. Raise it when a run needs to reason
     * harder and the clock allows. `gemini-3.8-flash` takes `low`, `medium` and
     * `high` only; `minimal` is for the lite models.
     */
    GEMINI_THINKING_LEVEL: z.enum(['minimal', 'low', 'medium', 'high', 'xhigh']).default('low'),

    /**
     * How long one model call may take before it is abandoned.
     *
     * A turn that never comes back used to be unstoppable: the run's time limit
     * is checked between turns, so a single slow call ran past five minutes
     * with nobody able to interrupt it. Abandoning the call turns that into a
     * `SERVER_ERROR`, which the retry ladder and the fallback model already
     * know how to answer — and the fallback answered the live run's failed turn
     * in one second (AI_AGENT.md §6).
     */
    GEMINI_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(600_000).default(45_000),

    /**
     * Input tokens one model may be sent per minute before the next turn waits
     * (KAN-24). Below the free tier's 250.000 on purpose: the size of a turn is
     * an estimate until the model reports it.
     */
    GEMINI_INPUT_TPM_BUDGET: z.coerce.number().int().min(1_000).default(200_000),
    /**
     * Requests one model may be sent per minute, by every run together. Below the
     * 15 the free tier is said to allow, because a request that is refused still
     * counts towards the day's quota (INFRA.md §8).
     */
    GEMINI_RPM_BUDGET: z.coerce.number().int().min(1).max(10_000).default(12),

    /**
     * Demo logins one address may make per minute. A room of judges behind one
     * router shares an address, so this stops a script and not a crowd.
     */
    DEMO_LOGIN_MAX_PER_MINUTE: z.coerce.number().int().min(1).max(1_000).default(30),

    /**
     * Proxies in front of the API that append to `X-Forwarded-For`: 1 on Cloud
     * Run, 0 where the browser connects directly. Zero by default, because
     * trusting a proxy that is not there means trusting the caller's own header.
     */
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),

    /** At least 32 bytes of randomness (INFRA.md §2). */
    JWT_SECRET: z.string().min(32, 'JWT_SECRET minimal 32 karakter').optional(),

    /**
     * The day the demo's world is on (`demo-clock.ts`): the dashboard, the mock
     * suppliers, and the day a run sends its RFQs.
     *
     * The demo data cooks in January 2027, so on any real today the active
     * period is entirely in the future and the dashboard would say "no service
     * date left" — the one screen a judge opens first. The mock suppliers also
     * answer by the day they are asked, so without it the same goal costs
     * something else every day (INFRA.md §2).
     *
     * A date, not a timestamp: it answers "which day is it", and an hour in it
     * would raise a timezone question the answer does not depend on. It is
     * only read through `DemoClock`, so no date is ever hardcoded in the code.
     */
    DEMO_AS_OF: unsetWhenEmpty(z.iso.date().optional()),

    /**
     * Enables `/demo/*`: the fixture replayed as SSE, and `POST /demo/reset`,
     * which empties the transaction tables (BACKEND.md §4).
     *
     * Separate from `DEMO_MODE`, which gates the mock supplier portal. This one
     * gates a route that pretends to be a live agent run, and conflating the
     * two would mean turning on the mock marketplace also turns on a stream
     * that is not really happening. Off by default, and a plain 404 when off
     * rather than a 403: a route that answers 403 confirms it exists.
     */
    DEMO_ENDPOINTS: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),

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
    // Long enough to pass the length check, and known to everybody.
    if (env.JWT_SECRET === INSECURE_DEV_JWT_SECRET || isPlaceholder(env.JWT_SECRET)) {
      ctx.addIssue({
        code: 'custom',
        path: ['JWT_SECRET'],
        message: 'JWT_SECRET masih teks contoh atau kunci pengembangan',
      });
    }
    if (env.AGENT_MODE === 'live' && env.GEMINI_API_KEY === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['GEMINI_API_KEY'],
        message: 'GEMINI_API_KEY wajib saat AGENT_MODE=live',
      });
    }
    if (env.AGENT_MODE === 'live' && isPlaceholder(env.GEMINI_API_KEY)) {
      ctx.addIssue({
        code: 'custom',
        path: ['GEMINI_API_KEY'],
        message: 'GEMINI_API_KEY masih teks contoh',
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
