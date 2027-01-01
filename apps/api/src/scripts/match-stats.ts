/**
 * `pnpm --filter @dapurjaga/api match:stats`: how many bill lines match without
 * anyone looking (T-50, PRD.md US-3, for T-61).
 *
 * Reads `DATABASE_URL` and writes nothing: every bill that `match_invoice` has
 * matched or still would is judged again by the same function. Exits 1 under the
 * PRD's 90%. The figure is about the seed's synthetic bills, not real ones.
 */

import { PrismaPg } from '@prisma/adapter-pg';

import { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { scoreLines } from '../modules/invoice/domain/match-summary.js';
import { matchInvoice } from '../modules/invoice/domain/three-way-match.js';
import { findMatchSources } from '../modules/invoice/infrastructure/match-source.js';
import { parseRuleParams } from '../modules/rules/domain/rule-params.js';

const TARGET_BASIS_POINTS = 9_000;

async function main(): Promise<number> {
  const connectionString = process.env.DATABASE_URL;
  if (connectionString === undefined || connectionString === '') {
    process.stderr.write('DATABASE_URL belum diisi.\n');
    return 1;
  }
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  try {
    const config = await prisma.ruleConfig.findFirstOrThrow({ orderBy: { version: 'desc' } });
    const sources = await findMatchSources(prisma, {
      // Leaves out bills that were seeded as matched and never went through it.
      OR: [{ status: { in: ['RECEIVED', 'DISPUTED'] } }, { matchResult: { not: Prisma.AnyNull } }],
    });
    const results = sources.map(({ number, input }) => ({
      number,
      // Claims do not matter here: they settle a bill, not a line.
      result: matchInvoice({
        ...input,
        claims: [],
        params: parseRuleParams(config.params),
        ruleConfigVersion: config.version,
      }),
    }));

    const { lineCount, okLineCount, autoMatchedBasisPoints } = scoreLines(
      results.map(({ result }) => result),
    );
    for (const { number, result } of results) {
      const ok = result.lines.filter(({ status }) => status === 'OK').length;
      process.stdout.write(
        `  ${number.padEnd(28)} ${String(ok)}/${String(result.lines.length)} baris cocok${result.reasons.length === 0 ? '' : ` · ${result.reasons.join(' ')}`}\n`,
      );
    }
    const percent = (autoMatchedBasisPoints / 100).toFixed(2).replace('.', ',');
    process.stdout.write(
      `Baris cocok otomatis: ${String(okLineCount)} dari ${String(lineCount)} (${percent}%), target 90%.\n`,
    );
    return autoMatchedBasisPoints >= TARGET_BASIS_POINTS ? 0 : 1;
  } finally {
    await prisma.$disconnect();
  }
}

process.exitCode = await main().catch((error: unknown) => {
  // The name only: a connection error can quote the connection string.
  process.stderr.write(
    `match:stats gagal: ${error instanceof Error ? error.name : 'sebab tidak diketahui'}\n`,
  );
  return 1;
});
