import { Injectable } from '@nestjs/common';

import { PrismaService } from '../../prisma/prisma.service.js';

import type { ReferencePriceRow } from './domain/reference-price.js';
import type { RuleConfigRow } from './domain/rule-config.js';

const REFERENCE_PRICE_SELECT = {
  kind: true,
  priceZone: true,
  priceRupiah: true,
  effectiveFrom: true,
  source: true,
  sourceNote: true,
} as const;

/**
 * Prisma access for the rule parameters (BACKEND.md §1).
 *
 * Reads only. There is no write path on purpose: a rule change in the MVP is a
 * seed or a migration, so this class has no create, update or delete, and
 * `RuleConfig` has no update or delete anywhere in the codebase (T-26 §1, §5).
 *
 * The queries fetch candidates and leave the choice to the pure functions in
 * `domain/`: "latest effective version" is a rule, and a rule belongs in a
 * function a test can pin a clock on, not in an ORM clause.
 */
@Injectable()
export class RulesRepository {
  public constructor(private readonly prisma: PrismaService) {}

  /**
   * Every version effective at or before `at`, newest version first.
   *
   * Taking a handful rather than one keeps the selection rule in
   * `resolveActiveVersion`, and the row count here is in the single digits for
   * the life of the project.
   */
  public async findEffectiveConfigs(at: Date): Promise<RuleConfigRow[]> {
    return this.prisma.ruleConfig.findMany({
      where: { effectiveFrom: { lte: at } },
      orderBy: { version: 'desc' },
      select: { version: true, effectiveFrom: true, params: true, note: true },
    });
  }

  /** One version by number, whatever its effective date. */
  public async findConfigByVersion(version: number): Promise<RuleConfigRow | null> {
    return this.prisma.ruleConfig.findUnique({
      where: { version },
      select: { version: true, effectiveFrom: true, params: true, note: true },
    });
  }

  /**
   * Reference prices for one commodity code and zone, effective at or before
   * `at`. The commodity is addressed by `Ingredient.code` rather than its id:
   * the rule engine and the tools speak in commodity codes.
   */
  public async findReferencePrices(
    commodityCode: string,
    priceZone: number,
    at: Date,
  ): Promise<ReferencePriceRow[]> {
    return this.prisma.referencePrice.findMany({
      where: {
        priceZone,
        effectiveFrom: { lte: at },
        ingredient: { code: commodityCode },
      },
      orderBy: { effectiveFrom: 'desc' },
      select: REFERENCE_PRICE_SELECT,
    });
  }

  /** The same rows for many commodities at once, grouped by code. */
  public async findReferencePricesByCode(
    commodityCodes: readonly string[],
    priceZone: number,
    until: Date,
  ): Promise<Map<string, ReferencePriceRow[]>> {
    const rows = await this.prisma.referencePrice.findMany({
      where: {
        priceZone,
        effectiveFrom: { lte: until },
        ingredient: { code: { in: [...commodityCodes] } },
      },
      orderBy: { effectiveFrom: 'desc' },
      select: { ...REFERENCE_PRICE_SELECT, ingredient: { select: { code: true } } },
    });

    const byCode = new Map<string, ReferencePriceRow[]>();
    for (const { ingredient, ...price } of rows) {
      byCode.set(ingredient.code, [...(byCode.get(ingredient.code) ?? []), price]);
    }
    return byCode;
  }
}
