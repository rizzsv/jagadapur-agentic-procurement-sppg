import { Injectable } from '@nestjs/common';
import { serializeQuantity, type Unit } from '@dapurjaga/shared';

import { AuditService } from '../audit/application/audit.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';

import { toDispatchDate } from './domain/rfq-day.js';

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
  /** The run's clock, so the event is dated by the run and not by now. */
  occurredAt: Date;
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
        const dispatch = await tx.rfqDispatch.create({
          data: {
            sppgId: request.sppgId,
            supplierId: request.supplierId,
            dispatchDate: toDispatchDate(request.calendarDate),
            ...(request.agentRunId === null ? {} : { agentRunId: request.agentRunId }),
          },
          select: { rfqId: true },
        });

        await tx.quote.createMany({
          data: request.items.map((item) => ({
            supplierId: request.supplierId,
            ingredientId: item.ingredientId,
            periodId: request.periodId,
            unit: item.unit,
            status: 'REQUESTED' as const,
            ...(request.agentRunId === null ? {} : { agentRunId: request.agentRunId }),
          })),
          // A supplier already asked about this commodity in this period keeps
          // its existing Quote row: `Quote` is unique per period, and the daily
          // limit above is what stops a second RFQ anyway.
          skipDuplicates: true,
        });

        const quotes = await tx.quote.findMany({
          where: {
            periodId: request.periodId,
            supplierId: request.supplierId,
            ingredientId: { in: request.items.map((item) => item.ingredientId) },
          },
          select: { id: true, ingredientId: true },
        });

        await this.audit.record(tx, {
          sppgId: request.sppgId,
          occurredAt: request.occurredAt,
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

    await this.prisma.$transaction(
      lines.map((line) =>
        this.prisma.quote.update({
          where: { id: line.quoteId },
          data: {
            status: 'RECEIVED',
            unitPriceRupiah: line.unitPriceRupiah,
            quantityAvailable: serializeQuantity(line.quantityAvailableMilli),
            validUntil: line.validUntil,
            supplierNote: line.supplierNote,
            receivedAt: line.receivedAt,
          },
        }),
      ),
    );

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

    const result = await this.prisma.quote.updateMany({
      where: { id: { in: [...request.quoteIds] } },
      data: {
        status: 'REJECTED',
        supplierNote: request.supplierNote,
        receivedAt: request.receivedAt,
      },
    });

    return result.count;
  }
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
