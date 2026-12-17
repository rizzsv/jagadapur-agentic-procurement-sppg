import { defineConfig } from 'prisma/config';

/**
 * Prisma CLI configuration (Prisma 7 moved connection URLs out of the schema).
 *
 * Migrations use Neon's direct connection, never the pooled one (DATA.md §6);
 * the running application connects through @prisma/adapter-pg instead and does
 * not read this file. DIRECT_DATABASE_URL falls back to DATABASE_URL so a local
 * Postgres in Docker needs one variable rather than two.
 *
 * `env()` from prisma/config throws on a missing variable, so the fallback is
 * read from process.env directly. `prisma validate` needs no reachable database
 * and accepts a placeholder.
 */
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    // The data set itself is T-23; this wires the entry point only.
    seed: 'node --experimental-strip-types prisma/seed.ts',
  },
  datasource: {
    url: process.env.DIRECT_DATABASE_URL ?? process.env.DATABASE_URL ?? '',
    // Only `prisma migrate dev` and `migrate diff --from-migrations` need this.
    // docker-compose.yml provides one locally; it is never set in production.
    shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL ?? '',
  },
});
