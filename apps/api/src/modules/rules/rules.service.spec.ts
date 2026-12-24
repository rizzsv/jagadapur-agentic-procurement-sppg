import { describe, expect, it } from '@jest/globals';

import type { ReferencePriceRow } from './domain/reference-price.js';
import { INITIAL_RULE_PARAMS } from './domain/initial-rule-config.js';
import type { RuleConfigRow } from './domain/rule-config.js';
import type { RulesRepository } from './rules.repository.js';
import { RulesService } from './rules.service.js';

/**
 * The guarantee T-26 §3 rests on: a run locked onto version 1 keeps reading
 * version 1 after version 2 becomes effective. Everything else about the
 * service is a thin wrapper around the pure functions; this is the behaviour
 * that is not visible in either half on its own.
 */

const NOW = new Date('2026-12-19T03:00:00.000Z');

const VERSION_1: RuleConfigRow = {
  version: 1,
  effectiveFrom: new Date('2026-12-01T00:00:00.000Z'),
  params: INITIAL_RULE_PARAMS,
  note: 'Nilai awal; [Asumsi] menunggu verifikasi OD-5',
};

/** Version 2 tightens the supplier share cap, the way OD-5 might. */
const VERSION_2: RuleConfigRow = {
  version: 2,
  effectiveFrom: new Date('2026-12-18T00:00:00.000Z'),
  params: { ...INITIAL_RULE_PARAMS, maxSupplierShare: 0.15 },
  note: 'Pangsa pemasok diperketat',
};

/**
 * Stands in for Prisma. The filtering mirrors the repository's `where` clause,
 * so the selection rule under test stays the domain function's.
 */
class FakeRulesRepository {
  public constructor(
    private readonly rows: readonly RuleConfigRow[],
    private readonly prices: readonly ReferencePriceRow[] = [],
  ) {}

  public findEffectiveConfigs(at: Date): Promise<RuleConfigRow[]> {
    return Promise.resolve(
      this.rows
        .filter((row) => row.effectiveFrom.getTime() <= at.getTime())
        .sort((left, right) => right.version - left.version),
    );
  }

  public findConfigByVersion(version: number): Promise<RuleConfigRow | null> {
    return Promise.resolve(this.rows.find((row) => row.version === version) ?? null);
  }

  public findReferencePricesByCode(
    commodityCodes: readonly string[],
    priceZone: number,
    until: Date,
  ): Promise<Map<string, ReferencePriceRow[]>> {
    // Only CABAI is published here, so any other code has no rows at all.
    const rows = this.prices.filter(
      (row) => row.priceZone === priceZone && row.effectiveFrom.getTime() <= until.getTime(),
    );
    return Promise.resolve(new Map(commodityCodes.includes('CABAI') ? [['CABAI', rows]] : []));
  }

  public findReferencePrices(
    _commodityCode: string,
    priceZone: number,
    at: Date,
  ): Promise<ReferencePriceRow[]> {
    return Promise.resolve(
      this.prices.filter(
        (price) => price.priceZone === priceZone && price.effectiveFrom.getTime() <= at.getTime(),
      ),
    );
  }
}

function serviceWith(
  rows: readonly RuleConfigRow[],
  prices: readonly ReferencePriceRow[] = [],
): RulesService {
  return new RulesService(new FakeRulesRepository(rows, prices) as unknown as RulesRepository);
}

describe('RulesService.getActive', () => {
  it('should return the seeded version 1 when it is the only one', async () => {
    const active = await serviceWith([VERSION_1]).getActive(NOW);

    expect(active.version).toBe(1);
    expect(active.params.maxSupplierShare).toBe(0.2);
    expect(active.params.ingredientBudgetPerPortion.kelompokB).toBe(10_000n);
  });

  it('should return the newest effective version once a second one lands', async () => {
    const active = await serviceWith([VERSION_1, VERSION_2]).getActive(NOW);

    expect(active.version).toBe(2);
    expect(active.params.maxSupplierShare).toBe(0.15);
  });

  it('should ignore a version staged for a future date', async () => {
    const future: RuleConfigRow = {
      ...VERSION_2,
      effectiveFrom: new Date('2027-02-01T00:00:00.000Z'),
    };

    const active = await serviceWith([VERSION_1, future]).getActive(NOW);

    expect(active.version).toBe(1);
  });

  it('should throw when the rule table is empty rather than invent defaults', async () => {
    await expect(serviceWith([]).getActive(NOW)).rejects.toThrow(
      /Tidak ada versi parameter aturan/,
    );
  });

  it('should throw when the stored params do not validate', async () => {
    const broken: RuleConfigRow = { ...VERSION_1, params: { minSuppliers: 15 } };

    await expect(serviceWith([broken]).getActive(NOW)).rejects.toThrow(/versi 1 tidak sah/);
  });
});

describe('RulesService.getByVersion', () => {
  it('should keep a locked run on its own version after a newer one is active', async () => {
    const service = serviceWith([VERSION_1, VERSION_2]);

    // What a run started on version 1 reads for the rest of its life.
    const locked = await service.getByVersion(VERSION_1.version);
    // What a run started now would be judged against.
    const active = await service.getActive(NOW);

    expect(locked.version).toBe(1);
    expect(locked.params.maxSupplierShare).toBe(0.2);
    expect(active.version).toBe(2);
    expect(active.params.maxSupplierShare).toBe(0.15);
  });

  it('should return a version that is not effective yet, for a replay', async () => {
    const future: RuleConfigRow = {
      ...VERSION_2,
      effectiveFrom: new Date('2027-02-01T00:00:00.000Z'),
    };

    expect((await serviceWith([VERSION_1, future]).getByVersion(2)).version).toBe(2);
  });

  it('should throw RULE_CONFIG_VERSION_NOT_FOUND for a version that does not exist', async () => {
    await expect(serviceWith([VERSION_1]).getByVersion(99)).rejects.toThrow(
      /Versi parameter aturan 99 tidak ada/,
    );
  });
});

describe('RulesService.getReferencePrice', () => {
  const prices: ReferencePriceRow[] = [
    {
      kind: 'HAP',
      priceZone: 1,
      priceRupiah: 36_000n,
      effectiveFrom: new Date('2026-10-01T00:00:00.000Z'),
      source: 'Panel Harga Pangan Badan Pangan Nasional',
      sourceNote: null,
    },
    {
      kind: 'HAP',
      priceZone: 1,
      priceRupiah: 40_000n,
      effectiveFrom: new Date('2026-12-01T00:00:00.000Z'),
      source: 'Panel Harga Pangan Badan Pangan Nasional',
      sourceNote: null,
    },
    {
      kind: 'HAP',
      priceZone: 2,
      priceRupiah: 42_000n,
      effectiveFrom: new Date('2026-12-01T00:00:00.000Z'),
      source: 'Panel Harga Pangan Badan Pangan Nasional',
      sourceNote: null,
    },
  ];

  it('should return the ceiling in force on the given date', async () => {
    const service = serviceWith([VERSION_1], prices);

    expect((await service.getReferencePrice('CABAI', 1, NOW)).priceRupiah).toBe(40_000n);
  });

  it('should return the earlier ceiling for a date before the update', async () => {
    const service = serviceWith([VERSION_1], prices);
    const at = new Date('2026-11-15T00:00:00.000Z');

    expect((await service.getReferencePrice('CABAI', 1, at)).priceRupiah).toBe(36_000n);
  });

  it('should read the zone it was asked for', async () => {
    const service = serviceWith([VERSION_1], prices);

    expect((await service.getReferencePrice('CABAI', 2, NOW)).priceRupiah).toBe(42_000n);
  });

  it('should name the commodity and zone when no ceiling applies', async () => {
    const service = serviceWith([VERSION_1], prices);
    const at = new Date('2026-09-01T00:00:00.000Z');

    await expect(service.getReferencePrice('CABAI', 1, at)).rejects.toThrow(/CABAI \(zona 1\)/);
  });

  it('should answer a batch exactly as it answers one commodity at a time', async () => {
    const service = serviceWith([VERSION_1], prices);
    const earlier = new Date('2026-11-15T00:00:00.000Z');

    const priceOf = await service.getReferencePrices(['CABAI', 'IKAN'], 1, NOW);

    expect(priceOf('CABAI', NOW)).toEqual(await service.getReferencePrice('CABAI', 1, NOW));
    // Read once up to the latest date, and still the older ceiling for the
    // older line: a batch that took the newest row would rewrite history.
    expect(priceOf('CABAI', earlier)).toEqual(await service.getReferencePrice('CABAI', 1, earlier));
    expect(priceOf('CABAI', new Date('2026-09-01T00:00:00.000Z'))).toBeNull();
    expect(priceOf('IKAN', NOW)).toBeNull();
  });
});
