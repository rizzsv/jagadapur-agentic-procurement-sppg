/**
 * `pnpm demo:reset`: the demo back to its seed (KAN-45, INFRA.md §9).
 *
 * Refuses to open a connection until `DEMO_RESET_CONFIRM` names the host it is
 * about to empty. Runs through `tsx` like the seed does: nothing here is
 * resolved by Nest, so it needs no build.
 *
 * It cannot clear what a running API remembers in memory. Restart that API, or
 * use `POST /demo/reset` instead.
 */

import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from '../generated/prisma/client.js';
import {
  RESET_LIMIT_MS,
  resetDemo,
  type DemoResetResult,
} from '../modules/demo/reset/reset-demo.js';
import { readResetTarget, withoutCredentials } from '../modules/demo/reset/reset-target.js';

function seconds(ms: number): string {
  return `${(ms / 1_000).toFixed(1).replace('.', ',')} detik`;
}

function report(result: DemoResetResult): string {
  return [
    `demo:reset di host ${result.host} selesai dalam ${seconds(result.durationMs)}. Baris sebelum -> sesudah:`,
    ...result.tables.map(
      ({ table, before, after }) => `  ${table.padEnd(17)} ${String(before)} -> ${String(after)}`,
    ),
    '',
  ].join('\n');
}

async function main(): Promise<number> {
  const { databaseUrl } = readResetTarget(process.env);
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
  try {
    const result = await resetDemo({ prisma, databaseUrl, mockState: null });
    process.stdout.write(report(result));
    if (result.durationMs > RESET_LIMIT_MS) {
      process.stderr.write(`Data sudah kembali, tetapi lewat batas ${seconds(RESET_LIMIT_MS)}.\n`);
      return 1;
    }
    return 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(
      `Reset gagal, data tidak berubah: ${withoutCredentials(message, databaseUrl)}\n`,
    );
    return 1;
  } finally {
    await prisma.$disconnect();
  }
}

process.exitCode = await main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  return 1;
});
