import { Injectable } from '@nestjs/common';
import { parseQuantity, type QuoteStatus, type Unit } from '@dapurjaga/shared';

import { PrismaService } from '../../prisma/prisma.service.js';

import type {
  RequirementIngredient,
  RequirementMenuDay,
  RequirementStock,
} from './domain/requirements.js';

/**
 * Every database read the seven read tools make (BACKEND.md §1).
 *
 * Read only: no create, update or delete. A read tool that could write would be
 * a gate nobody opened (AI_AGENT.md §3).
 *
 * Prisma types stop here. `Decimal` becomes a `bigint` of thousandths and
 * `BigInt` stays a bigint, so neither the handlers nor the domain ever sees an
 * ORM type or a `number` standing in for a quantity (BACKEND.md §2.4).
 */

export interface PeriodRow {
  id: string;
  sppgId: string;
  startDate: Date;
  endDate: Date;
}

export interface CatalogRow {
  id: string;
  code: string;
  name: string;
  unit: Unit;
  category: string;
  isPortalMandatory: boolean;
  isProhibited: boolean;
  prohibitedReason: string | null;
}

export interface StockRow {
  ingredientId: string;
  ingredientCode: string;
  name: string;
  unit: Unit;
  quantityMilli: bigint;
  countedAt: Date;
}

export interface SupplierRow {
  id: string;
  code: string;
  name: string;
  isLocal: boolean;
  district: string;
  province: string;
  contactLabel: string | null;
}

export interface QuoteRow {
  id: string;
  status: QuoteStatus;
  supplierId: string;
  supplierCode: string;
  supplierName: string;
  supplierIsLocal: boolean;
  supplierIsActive: boolean;
  ingredientId: string;
  ingredientCode: string;
  unit: Unit;
  unitPriceRupiah: bigint | null;
  quantityAvailableMilli: bigint | null;
  validUntil: Date | null;
  supplierNote: string | null;
  receivedAt: Date | null;
}

@Injectable()
export class ToolsRepository {
  public constructor(private readonly prisma: PrismaService) {}

  public async findPeriod(periodId: string): Promise<PeriodRow | null> {
    return this.prisma.period.findUnique({
      where: { id: periodId },
      select: { id: true, sppgId: true, startDate: true, endDate: true },
    });
  }

  /** The price zone HET/HAP is looked up in, which comes from the kitchen (R1). */
  public async findPriceZone(sppgId: string): Promise<number | null> {
    const sppg = await this.prisma.sppg.findUnique({
      where: { id: sppgId },
      select: { priceZone: true },
    });
    return sppg?.priceZone ?? null;
  }

  /** Menu days of a period inside an inclusive date range, earliest first. */
  public async findMenuDays(
    periodId: string,
    startDate: Date,
    endDate: Date,
  ): Promise<(RequirementMenuDay & { notes: string | null; portionGroups: unknown })[]> {
    return this.prisma.menuPlan.findMany({
      where: { periodId, serviceDate: { gte: startDate, lte: endDate } },
      orderBy: { serviceDate: 'asc' },
      select: { serviceDate: true, portions: true, portionGroups: true, items: true, notes: true },
    });
  }

  public async findIngredientsByIds(
    ids: readonly string[],
  ): Promise<(RequirementIngredient & { isProhibited: boolean })[]> {
    return this.prisma.ingredient.findMany({
      where: { id: { in: [...ids] } },
      select: {
        id: true,
        code: true,
        name: true,
        unit: true,
        shrinkageBasisPoints: true,
        isProhibited: true,
      },
    });
  }

  public async findIngredientByCode(code: string): Promise<CatalogRow | null> {
    return this.prisma.ingredient.findUnique({
      where: { code },
      select: {
        id: true,
        code: true,
        name: true,
        unit: true,
        category: true,
        isPortalMandatory: true,
        isProhibited: true,
        prohibitedReason: true,
      },
    });
  }

  /**
   * Catalog search over code, name and category. `insensitive` matters: the
   * model writes "beras" where the seed writes "Beras Premium".
   */
  public async searchIngredients(
    query: string,
    category: string | undefined,
    limit: number,
  ): Promise<CatalogRow[]> {
    return this.prisma.ingredient.findMany({
      where: {
        ...(category === undefined ? {} : { category: { equals: category, mode: 'insensitive' } }),
        OR: [
          { code: { contains: query, mode: 'insensitive' } },
          { name: { contains: query, mode: 'insensitive' } },
          { category: { contains: query, mode: 'insensitive' } },
        ],
      },
      orderBy: { code: 'asc' },
      take: limit,
      select: {
        id: true,
        code: true,
        name: true,
        unit: true,
        category: true,
        isPortalMandatory: true,
        isProhibited: true,
        prohibitedReason: true,
      },
    });
  }

  /**
   * The newest stock count per commodity for one kitchen.
   *
   * `distinct` with the ordering below is Postgres' DISTINCT ON: one row per
   * commodity, the most recently counted one. Doing it in SQL rather than in
   * JavaScript keeps an old count from ever reaching the agent.
   */
  public async findLatestStock(
    sppgId: string,
    ingredientCodes: readonly string[] | undefined,
  ): Promise<StockRow[]> {
    const rows = await this.prisma.stockItem.findMany({
      where: {
        sppgId,
        ...(ingredientCodes === undefined
          ? {}
          : { ingredient: { code: { in: [...ingredientCodes] } } }),
      },
      distinct: ['ingredientId'],
      orderBy: [{ ingredientId: 'asc' }, { countedAt: 'desc' }],
      select: {
        ingredientId: true,
        quantity: true,
        unit: true,
        countedAt: true,
        ingredient: { select: { code: true, name: true } },
      },
    });

    return rows.map((row) => ({
      ingredientId: row.ingredientId,
      ingredientCode: row.ingredient.code,
      name: row.ingredient.name,
      unit: row.unit,
      quantityMilli: parseQuantity(row.quantity.toString()),
      countedAt: row.countedAt,
    }));
  }

  /** Stock as the requirement calculation wants it: ids and thousandths only. */
  public async findStockForRequirements(sppgId: string): Promise<RequirementStock[]> {
    const rows = await this.findLatestStock(sppgId, undefined);
    return rows.map((row) => ({
      ingredientId: row.ingredientId,
      quantityMilli: row.quantityMilli,
    }));
  }

  /**
   * Active suppliers of one kitchen.
   *
   * The `select` is the control, not a convention: `bankName`,
   * `bankAccountHash` and `bankAccountLast4` are columns on this table and are
   * never listed, so no bank detail can reach a prompt even by accident
   * (SECURITY.md §1, DATA.md §1).
   *
   * No commodity filter here any more. Filtering on `quotes: { some: ... }`
   * meant "has already quoted for it", which made a supplier nobody had asked
   * yet invisible to `list_suppliers`; the supplier portal answers that
   * question now (T-28).
   */
  public async findSuppliers(sppgId: string, isLocal: boolean | undefined): Promise<SupplierRow[]> {
    return this.prisma.supplier.findMany({
      where: {
        sppgId,
        isActive: true,
        ...(isLocal === undefined ? {} : { isLocal }),
      },
      orderBy: [{ isLocal: 'desc' }, { code: 'asc' }],
      select: {
        id: true,
        code: true,
        name: true,
        isLocal: true,
        district: true,
        province: true,
        contactLabel: true,
      },
    });
  }

  /** Quotes of one period, optionally for a single commodity. */
  public async findQuotes(periodId: string, ingredientId: string | undefined): Promise<QuoteRow[]> {
    const rows = await this.prisma.quote.findMany({
      where: { periodId, ...(ingredientId === undefined ? {} : { ingredientId }) },
      orderBy: [{ ingredientId: 'asc' }, { unitPriceRupiah: 'asc' }],
      select: {
        id: true,
        status: true,
        supplierId: true,
        ingredientId: true,
        unit: true,
        unitPriceRupiah: true,
        quantityAvailable: true,
        validUntil: true,
        supplierNote: true,
        receivedAt: true,
        supplier: { select: { code: true, name: true, isLocal: true, isActive: true } },
        ingredient: { select: { code: true } },
      },
    });

    return rows.map((row) => ({
      id: row.id,
      status: row.status,
      supplierId: row.supplierId,
      supplierCode: row.supplier.code,
      supplierName: row.supplier.name,
      supplierIsLocal: row.supplier.isLocal,
      supplierIsActive: row.supplier.isActive,
      ingredientId: row.ingredientId,
      ingredientCode: row.ingredient.code,
      unit: row.unit,
      unitPriceRupiah: row.unitPriceRupiah,
      quantityAvailableMilli:
        row.quantityAvailable === null ? null : parseQuantity(row.quantityAvailable.toString()),
      validUntil: row.validUntil,
      supplierNote: row.supplierNote,
      receivedAt: row.receivedAt,
    }));
  }
}
