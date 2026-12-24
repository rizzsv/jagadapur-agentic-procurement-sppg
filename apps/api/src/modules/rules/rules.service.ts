import { Injectable } from '@nestjs/common';

import {
  findEffectiveReferencePrice,
  resolveEffectiveReferencePrice,
  type ReferencePriceRow,
} from './domain/reference-price.js';
import { RuleConfigError } from './domain/errors.js';
import {
  parseRuleConfig,
  resolveActiveVersion,
  type RuleConfigRecord,
} from './domain/rule-config.js';
import { RulesRepository } from './rules.repository.js';

/** The ceiling of one commodity on one date, or null when none is published. */
export type ReferencePriceLookup = (commodityCode: string, at: Date) => ReferencePriceRow | null;

/**
 * Reads the rule parameters R1-R10 are judged against (T-26, ADR-008).
 *
 * Two reads, deliberately separate:
 *  - `getActive()` is for starting something new. It resolves the version in
 *    force now, and a run records that number before its first tool call.
 *  - `getByVersion()` is for everything after. A run that started on version 1
 *    keeps reading version 1 even once version 2 is effective, so a decision
 *    can be explained against the numbers it was actually made against.
 *
 * Every read validates `params` with Zod and throws on a bad row. There is no
 * write path: a parameter change is a new seeded version (T-26 §5).
 */
@Injectable()
export class RulesService {
  public constructor(private readonly repository: RulesRepository) {}

  /** The version in force at `at`, which defaults to now. */
  public async getActive(at: Date = new Date()): Promise<RuleConfigRecord> {
    const configs = await this.repository.findEffectiveConfigs(at);
    const active = resolveActiveVersion(configs, at);
    return parseRuleConfig(active);
  }

  /** One version by number, for a run that already locked onto it. */
  public async getByVersion(version: number): Promise<RuleConfigRecord> {
    const row = await this.repository.findConfigByVersion(version);
    if (row === null) {
      throw new RuleConfigError(
        'RULE_CONFIG_VERSION_NOT_FOUND',
        `Versi parameter aturan ${String(version)} tidak ada`,
      );
    }
    return parseRuleConfig(row);
  }

  /**
   * The HET/HAP ceiling for a commodity in a zone, as it stood at `at` (R1).
   * Stays in `ReferencePrice`, never moved into `RuleConfig` (DATA.md §3).
   */
  public async getReferencePrice(
    commodityCode: string,
    priceZone: number,
    at: Date,
  ): Promise<ReferencePriceRow> {
    const prices = await this.repository.findReferencePrices(commodityCode, priceZone, at);
    return resolveEffectiveReferencePrice(
      prices,
      at,
      `${commodityCode} (zona ${String(priceZone)})`,
    );
  }

  /**
   * The ceilings of many commodities in one query (KAN-43 decision 5).
   *
   * `until` is the latest date the caller will ask about. The choice per date
   * stays in the domain function, so this answers exactly what
   * `getReferencePrice` would, one line at a time, for a single round trip.
   */
  public async getReferencePrices(
    commodityCodes: readonly string[],
    priceZone: number,
    until: Date,
  ): Promise<ReferencePriceLookup> {
    const pricesByCode = await this.repository.findReferencePricesByCode(
      commodityCodes,
      priceZone,
      until,
    );
    return (commodityCode, at) =>
      findEffectiveReferencePrice(pricesByCode.get(commodityCode) ?? [], at);
  }
}
