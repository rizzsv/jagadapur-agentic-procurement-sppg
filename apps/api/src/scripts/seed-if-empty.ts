/** `pnpm --filter @dapurjaga/api db:seed-if-empty`: the seed step of a deploy. */

import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from '../generated/prisma/client.js';
import { withoutCredentials } from '../modules/demo/reset/reset-target.js';
import { seedIfEmpty } from '../seed/seed-if-empty.js';

async function main(): Promise<number> {
  const databaseUrl = process.env.DIRECT_DATABASE_URL ?? '';
  if (databaseUrl === '') {
    process.stderr.write('DIRECT_DATABASE_URL harus diisi untuk seed deploy.\n');
    return 1;
  }

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
  try {
    const outcome = await seedIfEmpty(prisma);
    process.stdout.write(
      outcome === 'seeded'
        ? 'Database kosong: seed demo sudah diisi.\n'
        : 'Database sudah berisi: seed dilewati, tidak ada baris yang diubah.\n',
    );
    return 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(
      `Seed gagal, database tidak berubah: ${withoutCredentials(message, databaseUrl)}\n`,
    );
    return 1;
  } finally {
    await prisma.$disconnect();
  }
}

process.exitCode = await main();
