import { describe, expect, it } from 'vitest';

import {
  PortionGroupsError,
  PortionGroupsSchema,
  parsePortionGroups,
  splitPortionsByShare,
  totalPortionsOf,
} from './portion-groups.js';

/**
 * The split R5 reads (KAN-19).
 *
 * Every case here is a way the budget could be made to say something the
 * kitchen never agreed to: a total that is not the day's total inflates or
 * deflates the allowance, and a negative group does it while looking tidy.
 */

const CONTEXT = { portions: 3_000, maxPortionsPerDay: 3_000 };

describe('PortionGroupsSchema', () => {
  it('should accept the seed split', () => {
    const parsed = PortionGroupsSchema.safeParse([
      { groupCode: 'kelompokA', portions: 1_200 },
      { groupCode: 'kelompokB', portions: 1_800 },
    ]);

    expect(parsed.success).toBe(true);
  });

  it('should reject a negative group', () => {
    const parsed = PortionGroupsSchema.safeParse([{ groupCode: 'kelompokA', portions: -1 }]);

    expect(parsed.success).toBe(false);
  });

  it('should reject a fractional group, which is not a thing a kitchen serves', () => {
    const parsed = PortionGroupsSchema.safeParse([{ groupCode: 'kelompokA', portions: 1_200.5 }]);

    expect(parsed.success).toBe(false);
  });

  it('should reject portions written as a string rather than coercing them', () => {
    const parsed = PortionGroupsSchema.safeParse([{ groupCode: 'kelompokA', portions: '1200' }]);

    expect(parsed.success).toBe(false);
  });

  it('should reject an unknown group code', () => {
    const parsed = PortionGroupsSchema.safeParse([{ groupCode: 'kelompokC', portions: 10 }]);

    expect(parsed.success).toBe(false);
  });

  it('should reject an empty split', () => {
    expect(PortionGroupsSchema.safeParse([]).success).toBe(false);
  });

  it('should reject the same group twice, which makes the total ambiguous', () => {
    const parsed = PortionGroupsSchema.safeParse([
      { groupCode: 'kelompokA', portions: 1_000 },
      { groupCode: 'kelompokA', portions: 2_000 },
    ]);

    expect(parsed.success).toBe(false);
  });

  it('should reject a field the schema does not know', () => {
    const parsed = PortionGroupsSchema.safeParse([
      { groupCode: 'kelompokA', portions: 1_200, budgetPerPortionRupiah: '8000' },
    ]);

    // The budget belongs in RuleConfig. Accepting a copy here would be the
    // second source of truth this schema exists to avoid.
    expect(parsed.success).toBe(false);
  });
});

describe('parsePortionGroups', () => {
  it('should return the split when it adds up to the day', () => {
    const groups = parsePortionGroups(
      [
        { groupCode: 'kelompokA', portions: 1_200 },
        { groupCode: 'kelompokB', portions: 1_800 },
      ],
      CONTEXT,
    );

    expect(totalPortionsOf(groups)).toBe(3_000);
  });

  it('should refuse a total that is not the day total', () => {
    expect(() =>
      parsePortionGroups(
        [
          { groupCode: 'kelompokA', portions: 1_200 },
          { groupCode: 'kelompokB', portions: 1_700 },
        ],
        CONTEXT,
      ),
    ).toThrow(PortionGroupsError);
  });

  it('should name the mismatch rather than only refusing it', () => {
    try {
      parsePortionGroups([{ groupCode: 'kelompokA', portions: 2_999 }], CONTEXT);
      throw new Error('seharusnya ditolak');
    } catch (error) {
      expect(error).toBeInstanceOf(PortionGroupsError);
      expect((error as PortionGroupsError).code).toBe('PORTION_GROUPS_TOTAL_MISMATCH');
      expect((error as PortionGroupsError).message).toContain('2999');
      expect((error as PortionGroupsError).message).toContain('3000');
    }
  });

  it('should refuse a total above the daily cap, even when it matches the day', () => {
    expect(() =>
      parsePortionGroups([{ groupCode: 'kelompokA', portions: 3_001 }], {
        portions: 3_001,
        maxPortionsPerDay: 3_000,
      }),
    ).toThrow(/batas porsi harian/);
  });

  it('should refuse null, which is what an unfilled column reads as', () => {
    try {
      parsePortionGroups(null, CONTEXT);
      throw new Error('seharusnya ditolak');
    } catch (error) {
      expect((error as PortionGroupsError).code).toBe('PORTION_GROUPS_INVALID');
    }
  });

  it('should accept a group with no portions, as long as the rest add up', () => {
    // A day where only one group is served is a real menu, not a broken one.
    const groups = parsePortionGroups(
      [
        { groupCode: 'kelompokA', portions: 0 },
        { groupCode: 'kelompokB', portions: 3_000 },
      ],
      CONTEXT,
    );

    expect(groups).toHaveLength(2);
  });
});

describe('splitPortionsByShare', () => {
  it('should produce the seed 40/60 split', () => {
    expect(
      splitPortionsByShare(3_000, [
        { groupCode: 'kelompokA', share: 0.4 },
        { groupCode: 'kelompokB', share: 0.6 },
      ]),
    ).toEqual([
      { groupCode: 'kelompokA', portions: 1_200 },
      { groupCode: 'kelompokB', portions: 1_800 },
    ]);
  });

  it('should always add up to the whole, remainder included', () => {
    // 1.001 x 40% = 400,4: the floor is 400 and the last group takes 601, so
    // nothing is lost. A naive round on both sides would give 400 + 601 or
    // 400 + 600 depending on the arithmetic, and only one of those is a split.
    const groups = splitPortionsByShare(1_001, [
      { groupCode: 'kelompokA', share: 0.4 },
      { groupCode: 'kelompokB', share: 0.6 },
    ]);

    expect(totalPortionsOf(groups)).toBe(1_001);
    expect(groups).toEqual([
      { groupCode: 'kelompokA', portions: 400 },
      { groupCode: 'kelompokB', portions: 601 },
    ]);
  });

  it('should produce a split that parsePortionGroups accepts', () => {
    for (const portions of [1, 7, 999, 1_001, 3_000]) {
      const groups = splitPortionsByShare(portions, [
        { groupCode: 'kelompokA', share: 0.4 },
        { groupCode: 'kelompokB', share: 0.6 },
      ]);

      expect(() =>
        parsePortionGroups(groups, { portions, maxPortionsPerDay: 3_000 }),
      ).not.toThrow();
    }
  });
});
