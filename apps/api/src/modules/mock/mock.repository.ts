import { Injectable } from '@nestjs/common';

import type { Unit } from '@dapurjaga/shared';

import { PrismaService } from '../../prisma/prisma.service.js';

/**
 * The reads the mocks derive their answers from (BACKEND.md §1).
 *
 * Read only. The mocks invent prices and behaviour; they never write, and the
 * Quote rows an RFQ produces are written by the quote module, which is the one
 * that owns them.
 *
 * No bank column is ever selected. The mock payment rail does not take an
 * account and does not return one (SECURITY.md §1), so there is nothing here
 * for it to read.
 */

export interface MockSupplierRow {
  id: string;
  code: string;
  name: string;
  isLocal: boolean;
  sppgId: string;
  /** The zone the HET/HAP ceiling is looked up in, from the supplier's kitchen. */
  priceZone: number;
}

export interface MockIngredientRow {
  id: string;
  code: string;
  name: string;
  unit: Unit;
  isPortalMandatory: boolean;
  isProhibited: boolean;
}

const SUPPLIER_SELECT = {
  id: true,
  code: true,
  name: true,
  isLocal: true,
  sppgId: true,
  sppg: { select: { priceZone: true } },
} as const;

const INGREDIENT_SELECT = {
  id: true,
  code: true,
  name: true,
  unit: true,
  isPortalMandatory: true,
  isProhibited: true,
} as const;

interface SupplierWithZone {
  id: string;
  code: string;
  name: string;
  isLocal: boolean;
  sppgId: string;
  sppg: { priceZone: number };
}

function toSupplierRow(row: SupplierWithZone): MockSupplierRow {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    isLocal: row.isLocal,
    sppgId: row.sppgId,
    priceZone: row.sppg.priceZone,
  };
}

@Injectable()
export class MockRepository {
  public constructor(private readonly prisma: PrismaService) {}

  /**
   * Every active supplier, ordered by code.
   *
   * Not filtered by kitchen on purpose: the marketplace is a market, and the
   * anchor that guarantees every commodity has a seller has to be computed
   * over the same set everywhere or the portal and the marketplace would
   * disagree about who sells what. The demo has one kitchen.
   */
  public async findActiveSuppliers(): Promise<MockSupplierRow[]> {
    const rows = await this.prisma.supplier.findMany({
      where: { isActive: true },
      orderBy: { code: 'asc' },
      select: SUPPLIER_SELECT,
    });
    return rows.map(toSupplierRow);
  }

  public async findActiveSupplierById(supplierId: string): Promise<MockSupplierRow | null> {
    const row = await this.prisma.supplier.findFirst({
      where: { id: supplierId, isActive: true },
      select: SUPPLIER_SELECT,
    });
    return row === null ? null : toSupplierRow(row);
  }

  public async findIngredientByCode(code: string): Promise<MockIngredientRow | null> {
    return this.prisma.ingredient.findUnique({
      where: { code },
      select: INGREDIENT_SELECT,
    });
  }

  /** The whole catalogue, ordered by code, for deriving what a supplier sells. */
  public async findIngredients(codes?: readonly string[]): Promise<MockIngredientRow[]> {
    return this.prisma.ingredient.findMany({
      where: codes === undefined ? {} : { code: { in: [...codes] } },
      orderBy: { code: 'asc' },
      select: INGREDIENT_SELECT,
    });
  }
}
