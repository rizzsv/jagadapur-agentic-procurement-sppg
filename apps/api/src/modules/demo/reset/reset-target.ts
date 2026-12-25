/** The database a reset is about to empty. */
export interface ResetTarget {
  host: string;
  databaseUrl: string;
}

/**
 * The database the CLI may reset, or a refusal naming the host it read (KAN-45).
 *
 * The URL is chosen the way `prisma.config.ts` chooses it, direct before pooled,
 * because that is the one a shell set up for Neon really points at. The host
 * has to be typed out in full in `DEMO_RESET_CONFIRM`: a yes/no flag left in a
 * shell would agree to any database, a host agrees to one.
 *
 * No message here may contain the URL. It holds the password.
 */
export function readResetTarget(env: NodeJS.ProcessEnv): ResetTarget {
  const databaseUrl = env.DIRECT_DATABASE_URL ?? env.DATABASE_URL;
  if (databaseUrl === undefined || databaseUrl === '') {
    throw new Error('DIRECT_DATABASE_URL atau DATABASE_URL harus diisi untuk demo:reset.');
  }

  const host = databaseHostOf(databaseUrl);
  if (host === '') {
    throw new Error('Host tidak terbaca dari URL database. Periksa DIRECT_DATABASE_URL.');
  }
  if (env.DEMO_RESET_CONFIRM !== host) {
    throw new Error(
      `demo:reset akan mengosongkan data transaksi di host ${host}. Kalau memang itu tujuannya, jalankan lagi dengan DEMO_RESET_CONFIRM=${host}`,
    );
  }
  return { host, databaseUrl };
}

/** The host a connection string points at, or an empty string. */
export function databaseHostOf(databaseUrl: string): string {
  return URL.canParse(databaseUrl) ? new URL(databaseUrl).hostname : '';
}

/** A driver's message, safe to print: without the URL and without its password. */
export function withoutCredentials(message: string, databaseUrl: string): string {
  const password = URL.canParse(databaseUrl) ? new URL(databaseUrl).password : '';
  return [databaseUrl, password, decodeURIComponent(password)]
    .filter((secret) => secret !== '')
    .reduce((text, secret) => text.replaceAll(secret, '***'), message);
}
