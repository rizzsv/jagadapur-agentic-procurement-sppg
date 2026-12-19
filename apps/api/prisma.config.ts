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
// Empty string is not "no shadow database" to Prisma 7: it is an invalid URL.
// `migrate deploy` needs no shadow database at all, so an unset variable has to
// stay unset all the way into the config object.
const shadowDatabaseUrl = process.env.SHADOW_DATABASE_URL || undefined;

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    // The data set itself is T-23; this wires the entry point only.
    //
    // tsx, not `node --experimental-strip-types`. Node strips types but does
    // not remap import specifiers, and this package's NodeNext sources import
    // each other as `./x.js` (the file on disk being `./x.ts`). The moment the
    // seed imported anything from src/ that resolution failed with
    // ERR_MODULE_NOT_FOUND on every platform. tsx resolves `.js` to the `.ts`
    // beside it, which is exactly the tsconfig's convention and needs no change
    // to how the rest of the code is written.
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url: process.env.DIRECT_DATABASE_URL ?? process.env.DATABASE_URL ?? '',
    // Only `prisma migrate dev` and `migrate diff --from-migrations` need this,
    // and docker-compose.yml provides one locally. It is never set in
    // production, so the key is left out entirely rather than set to '':
    // Prisma 7 rejects an empty shadow URL with P1013 and refuses to run, which
    // made `prisma migrate deploy` fail before touching a single migration.
    ...(shadowDatabaseUrl === undefined ? {} : { shadowDatabaseUrl }),
  },
});
