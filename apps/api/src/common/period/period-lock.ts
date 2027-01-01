import { HttpException, HttpStatus } from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client.js';

type PeriodReader = Pick<Prisma.TransactionClient, '$queryRaw' | 'purchaseOrder'>;

/**
 * A write to a period G5 has closed: 409 over HTTP, `PERIOD_LOCKED` to the model.
 *
 * One class for every module, so a new write path needs the guard below and no
 * mapping of its own.
 */
export class PeriodLockedError extends HttpException {
  public constructor(sequence: number) {
    super(
      {
        error: {
          code: 'PERIOD_LOCKED',
          message: `Periode ${String(sequence)} sudah dikunci di G5. Tidak ada yang bisa diubah lagi.`,
          details: {},
        },
      },
      HttpStatus.CONFLICT,
    );
    this.message = `Periode ${String(sequence)} sudah dikunci di G5. Tidak ada yang bisa diubah lagi.`;
  }
}

/**
 * Refuses a write to a locked period (PRD.md US-5). Every write to a period's
 * data calls this first, in the transaction that writes.
 *
 * `FOR SHARE` is what makes it hold: `lock_period` takes the same row `FOR
 * UPDATE`, so it waits for writers already past this line, and a writer that
 * arrives later waits for the lock and then reads it. Called before any other
 * row is locked, so the two can never wait for each other.
 */
export async function assertPeriodWritable(
  tx: Pick<PeriodReader, '$queryRaw'>,
  ...periodIds: readonly string[]
): Promise<void> {
  if (periodIds.length === 0) {
    return;
  }
  const rows = await tx.$queryRaw<{ sequence: number; lockedAt: Date | null }[]>`
    SELECT "sequence", "lockedAt" FROM "Period"
    WHERE "id" IN (${Prisma.join([...new Set(periodIds)])})
    ORDER BY "id" FOR SHARE`;
  const locked = rows.find((row) => row.lockedAt !== null);
  if (locked !== undefined) {
    throw new PeriodLockedError(locked.sequence);
  }
}

/** The same for writes that know an order, a delivery or a bill, not a period. */
export async function assertOrdersWritable(
  tx: PeriodReader,
  where: Prisma.PurchaseOrderWhereInput,
): Promise<void> {
  const orders = await tx.purchaseOrder.findMany({
    where,
    distinct: ['periodId'],
    select: { periodId: true },
  });
  await assertPeriodWritable(tx, ...orders.map((order) => order.periodId));
}
