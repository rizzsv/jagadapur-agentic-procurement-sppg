import { Injectable } from '@nestjs/common';
import { serializeQuantity, type Unit } from '@dapurjaga/shared';

import { AuditService } from '../audit/application/audit.service.js';
import { assertPeriodWritable } from '../../common/period/period-lock.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';

import { jakartaCalendarDate, toDispatchDate } from './domain/rfq-day.js';

/**
 * Writes for the quote module (BACKEND.md §1).
 *
 * This is the one place in T-28 that writes. The mocks only ever read; the
 * records an RFQ produces belong here, beside the table that owns them.
 *
 * Prisma types stop at this boundary: a quantity arrives and leaves as a
 * bigint of thousandths, never a `Decimal` and never a `number`
 * (BACKEND.md §2.4).
 *
 * `claimRfq` writes its `RFQ_DISPATCHED` event inside the same transaction as
 * the claim (T-34 decision 7). One event per supplier rather than one per
 * `request_quotes` call, because the claim is the write and the claim is per
 * supplier: a round that reached fourteen suppliers and was rate-limited on a
 * fifteenth should say exactly that, and an aggregate event would have to be
 * written outside the transaction that decided it.
 */

/** Postgres' unique-violation code, as Prisma reports it. */
const UNIQUE_VIOLATION = 'P2002';

export interface RfqClaim {
  rfqId: string;
  /**
   * What the supplier portal receives as the id of this message.
   *
   * The RFQ's own id for the first message. A continuation gets its own,
   * because the portal answers a repeated id with the answer it already gave
   * (the idempotency a webhook retry relies on) and would never price the
   * added commodities.
   */
  messageId: string;
  /** The Quote ids the claim created or found, keyed by commodity id. */
  quoteIdByIngredientId: ReadonlyMap<string, string>;
}

export interface RfqClaimRequest {
  sppgId: string;
  periodId: string;
  supplierId: string;
  /** Jakarta calendar day, `YYYY-MM-DD`. */
  calendarDate: string;
  agentRunId: string | null;
  /** Readable in the trail, where a cuid says nothing to a reviewer. */
  supplierCode: string;
  /** The run's `asOf`: when the suppliers were asked, on the run's own day. */
  askedAt: Date;
  items: readonly { ingredientId: string; unit: Unit }[];
}

export interface QuoteLineResponse {
  quoteId: string;
  unitPriceRupiah: bigint;
  quantityAvailableMilli: bigint;
  validUntil: Date;
  supplierNote: string | null;
  receivedAt: Date;
}

export interface SupplierCandidateRow {
  id: string;
  code: string;
  isLocal: boolean;
}

export interface IngredientRow {
  id: string;
  code: string;
  unit: Unit;
  isProhibited: boolean;
}

@Injectable()
export class QuoteRepository {
  public constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Active suppliers of one kitchen. No bank column is selected. */
  public async findActiveSuppliers(sppgId: string): Promise<SupplierCandidateRow[]> {
    return this.prisma.supplier.findMany({
      where: { sppgId, isActive: true },
      orderBy: [{ isLocal: 'desc' }, { code: 'asc' }],
      select: { id: true, code: true, isLocal: true },
    });
  }

  public async findSuppliersByIds(
    sppgId: string,
    supplierIds: readonly string[],
  ): Promise<SupplierCandidateRow[]> {
    return this.prisma.supplier.findMany({
      where: { sppgId, isActive: true, id: { in: [...supplierIds] } },
      orderBy: [{ isLocal: 'desc' }, { code: 'asc' }],
      select: { id: true, code: true, isLocal: true },
    });
  }

  public async findIngredientsByCodes(codes: readonly string[]): Promise<IngredientRow[]> {
    return this.prisma.ingredient.findMany({
      where: { code: { in: [...codes] } },
      orderBy: { code: 'asc' },
      select: { id: true, code: true, unit: true, isProhibited: true },
    });
  }

  /**
   * Claims today for one supplier and opens its Quote rows, or returns null
   * when the day is already claimed.
   *
   * The claim *is* the insert. Counting today's dispatches and then inserting
   * would be a read-then-write that two concurrent runs both pass; here the
   * unique index on `(supplierId, dispatchDate)` decides, and the loser gets
   * P2002, which is the rate limit firing rather than a failure.
   *
   * Both writes are one transaction: a burned day with no Quote rows behind it
   * would block the supplier for the rest of the day for nothing.
   */
  public async claimRfq(request: RfqClaimRequest): Promise<RfqClaim | null> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await assertPeriodWritable(tx, request.periodId);
        const dispatch = await tx.rfqDispatch.create({
          data: {
            sppgId: request.sppgId,
            supplierId: request.supplierId,
            dispatchDate: toDispatchDate(request.calendarDate),
            ...(request.agentRunId === null ? {} : { agentRunId: request.agentRunId }),
          },
          select: { rfqId: true },
        });

        // A supplier already asked about a commodity in this period keeps its
        // Quote row — the row is unique per period — and has it reopened.
        const quotes = await openQuotes(tx, request, request.items);

        await this.audit.record(tx, {
          sppgId: request.sppgId,
          occurredAt: this.audit.now(),
          actorType: 'AGENT',
          actorId: null,
          actorRole: null,
          action: 'RFQ_DISPATCHED',
          entityType: 'RfqDispatch',
          entityId: dispatch.rfqId,
          runId: request.agentRunId,
          stepId: null,
          beforeHash: null,
          afterHash: null,
          data: {
            supplierId: request.supplierId,
            supplierCode: request.supplierCode,
            dispatchDate: request.calendarDate,
            periodId: request.periodId,
            quoteCount: quotes.length,
            ingredientCount: request.items.length,
          },
        });

        return {
          rfqId: dispatch.rfqId,
          messageId: dispatch.rfqId,
          quoteIdByIngredientId: new Map(quotes.map((quote) => [quote.ingredientId, quote.id])),
        };
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        return null;
      }
      throw error;
    }
  }

  /**
   * Adds commodities to an RFQ this same run already sent today (KAN-28).
   *
   * `request_quotes` takes twenty commodities a call, and a period can be short
   * of more. Without this the second call found every supplier's day already
   * claimed — by the first call — so the remaining commodities could never be
   * asked about, and an allocation that insists on complete quotes could never
   * run.
   *
   * What the limit exists to prevent still cannot happen. Only the run that
   * holds the day may continue it, and only with commodities it has not asked
   * this supplier about today: repeating a call adds nothing and returns null,
   * which the caller reports as `RATE_LIMITED`. The dispatch row is locked
   * first, so two overlapping calls cannot both find a commodity unasked.
   */
  public async continueRfq(request: RfqClaimRequest): Promise<RfqClaim | null> {
    const { agentRunId } = request;
    if (agentRunId === null) {
      return null;
    }
    return this.prisma.$transaction(async (tx) => {
      await assertPeriodWritable(tx, request.periodId);
      const [dispatch] = await tx.$queryRaw<{ rfqId: string }[]>`
        SELECT "rfqId" FROM "RfqDispatch"
        WHERE "supplierId" = ${request.supplierId}
          AND "dispatchDate" = ${toDispatchDate(request.calendarDate)}::date
          AND "agentRunId" = ${agentRunId}
        FOR UPDATE`;
      if (dispatch === undefined) {
        return null;
      }

      // Asked *in this RFQ*: by this run, on this day. Any older row belongs to
      // an earlier round whose prices may have run out since, and counting it
      // would leave those commodities impossible to ask about again.
      const mine = await tx.quote.findMany({
        where: { periodId: request.periodId, supplierId: request.supplierId, agentRunId },
        select: { ingredientId: true, requestedAt: true },
      });
      const asked = mine.filter(
        (quote) => jakartaCalendarDate(quote.requestedAt) === request.calendarDate,
      );
      const askedIds = new Set(asked.map((quote) => quote.ingredientId));
      const fresh = request.items.filter((item) => !askedIds.has(item.ingredientId));
      if (fresh.length === 0) {
        return null;
      }

      const quotes = await openQuotes(tx, request, fresh);

      await this.audit.record(tx, {
        sppgId: request.sppgId,
        occurredAt: this.audit.now(),
        actorType: 'AGENT',
        actorId: null,
        actorRole: null,
        action: 'RFQ_DISPATCHED',
        entityType: 'RfqDispatch',
        entityId: dispatch.rfqId,
        runId: agentRunId,
        stepId: null,
        beforeHash: null,
        afterHash: null,
        data: {
          supplierId: request.supplierId,
          supplierCode: request.supplierCode,
          dispatchDate: request.calendarDate,
          periodId: request.periodId,
          quoteCount: quotes.length,
          ingredientCount: fresh.length,
          // Same RFQ, further commodities: without this the trail would read
          // as a second RFQ on a day that allows one.
          continuation: true,
        },
      });

      return {
        rfqId: dispatch.rfqId,
        messageId: `${dispatch.rfqId}-${String(asked.length)}`,
        quoteIdByIngredientId: new Map(quotes.map((quote) => [quote.ingredientId, quote.id])),
      };
    });
  }

  /** The RFQ that already claimed this day, for reporting the limit. */
  public async findClaimedRfqId(supplierId: string, calendarDate: string): Promise<string | null> {
    const row = await this.prisma.rfqDispatch.findUnique({
      where: {
        supplierId_dispatchDate: {
          supplierId,
          dispatchDate: toDispatchDate(calendarDate),
        },
      },
      select: { rfqId: true },
    });
    return row?.rfqId ?? null;
  }

  /**
   * Records what a supplier offered, the way an inbound webhook would.
   *
   * Quantities are written through `serializeQuantity`, so the three decimals
   * `Decimal(12,3)` stores are the three decimals that were computed, with no
   * float in between.
   */
  public async recordOffers(lines: readonly QuoteLineResponse[]): Promise<number> {
    if (lines.length === 0) {
      return 0;
    }

    await this.prisma.$transaction(async (tx) => {
      await assertQuotesWritable(
        tx,
        lines.map((line) => line.quoteId),
      );
      for (const line of lines) {
        await tx.quote.update({
          where: { id: line.quoteId },
          data: {
            status: 'RECEIVED',
            unitPriceRupiah: line.unitPriceRupiah,
            quantityAvailable: serializeQuantity(line.quantityAvailableMilli),
            validUntil: line.validUntil,
            supplierNote: line.supplierNote,
            receivedAt: line.receivedAt,
          },
        });
      }
    });

    return lines.length;
  }

  /** Marks a supplier's quotes refused, keeping the reason it gave. */
  public async recordRejection(request: {
    quoteIds: readonly string[];
    supplierNote: string | null;
    receivedAt: Date;
  }): Promise<number> {
    if (request.quoteIds.length === 0) {
      return 0;
    }

    return this.prisma.$transaction(async (tx) => {
      await assertQuotesWritable(tx, request.quoteIds);
      const result = await tx.quote.updateMany({
        where: { id: { in: [...request.quoteIds] } },
        data: {
          status: 'REJECTED',
          supplierNote: request.supplierNote,
          receivedAt: request.receivedAt,
        },
      });
      return result.count;
    });
  }
}

async function assertQuotesWritable(
  tx: Prisma.TransactionClient,
  quoteIds: readonly string[],
): Promise<void> {
  const quotes = await tx.quote.findMany({
    where: { id: { in: [...quoteIds] } },
    distinct: ['periodId'],
    select: { periodId: true },
  });
  await assertPeriodWritable(tx, ...quotes.map((quote) => quote.periodId));
}

/**
 * The Quote rows one message to one supplier is waiting on.
 *
 * New commodities get a row. A commodity asked about before keeps its own,
 * restamped with the run and the moment that asked again — and if its old price
 * has run out, emptied back to `REQUESTED`. A dead price left as `RECEIVED`
 * would read as "never asked today" for as long as the supplier stays silent,
 * and `allocate_suppliers` would insist on a question nobody may repeat.
 */
async function openQuotes(
  tx: Prisma.TransactionClient,
  request: RfqClaimRequest,
  items: RfqClaimRequest['items'],
): Promise<{ id: string; ingredientId: string }[]> {
  const asking = {
    requestedAt: request.askedAt,
    ...(request.agentRunId === null ? {} : { agentRunId: request.agentRunId }),
  };
  await tx.quote.createMany({
    data: items.map((item) => ({
      supplierId: request.supplierId,
      ingredientId: item.ingredientId,
      periodId: request.periodId,
      unit: item.unit,
      status: 'REQUESTED' as const,
      ...asking,
    })),
    skipDuplicates: true,
  });

  const where = {
    periodId: request.periodId,
    supplierId: request.supplierId,
    ingredientId: { in: items.map((item) => item.ingredientId) },
  };
  await tx.quote.updateMany({ where, data: asking });
  await tx.quote.updateMany({
    where: { ...where, OR: [{ status: 'EXPIRED' }, { validUntil: { lt: request.askedAt } }] },
    data: {
      status: 'REQUESTED',
      unitPriceRupiah: null,
      quantityAvailable: null,
      validUntil: null,
      supplierNote: null,
      receivedAt: null,
    },
  });

  return tx.quote.findMany({ where, select: { id: true, ingredientId: true } });
}

/**
 * Whether Postgres refused the write because the row was already claimed.
 *
 * Checked by shape rather than with `instanceof`. The generated client bundles
 * its own copy of Prisma's runtime, so the error it throws is not an instance
 * of the `PrismaClientKnownRequestError` imported from the published package:
 * the check compiled, passed every test with a fake, and then matched nothing
 * against a real database — which is the whole limit silently not working.
 * The error code is the contract Prisma documents, so that is what is read.
 */
function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === UNIQUE_VIOLATION
  );
}
