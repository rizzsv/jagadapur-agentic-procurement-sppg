import { describe, expect, it } from 'vitest';

import {
  MoneyError,
  addRupiah,
  basisPointsOfQuantity,
  basisPointsOfRupiah,
  convertGramsToKilograms,
  exceedsShareCap,
  isWithinRupiahTolerance,
  multiplyRupiahByQuantity,
  parseQuantity,
  parseRupiah,
  serializeQuantity,
  serializeRupiah,
  shareInBasisPoints,
  subtractQuantityFloorZero,
  subtractRupiah,
  sumRupiah,
} from './money.js';

describe('parseRupiah', () => {
  it('should return a bigint when given a plain integer string', () => {
    expect(parseRupiah('27612000')).toBe(27_612_000n);
  });

  it('should keep the sign when given a negative amount', () => {
    expect(parseRupiah('-1500')).toBe(-1500n);
  });

  it('should keep full precision when the amount exceeds Number.MAX_SAFE_INTEGER', () => {
    expect(parseRupiah('9007199254740993')).toBe(9_007_199_254_740_993n);
  });

  it('should throw when the amount has a decimal part', () => {
    expect(() => parseRupiah('1500.50')).toThrow(MoneyError);
  });

  it('should throw when the amount is not a number', () => {
    expect(() => parseRupiah('Rp1.500')).toThrow(MoneyError);
  });

  it('should throw when the amount is empty', () => {
    expect(() => parseRupiah('')).toThrow(MoneyError);
  });
});

describe('serializeRupiah', () => {
  it('should render a string when given a bigint', () => {
    expect(serializeRupiah(27_612_000n)).toBe('27612000');
  });

  it('should round-trip through parseRupiah without loss', () => {
    const original = 9_007_199_254_740_993n;
    expect(parseRupiah(serializeRupiah(original))).toBe(original);
  });
});

describe('parseQuantity', () => {
  it('should scale to thousandths when given three decimals', () => {
    expect(parseQuantity('12.345')).toBe(12_345n);
  });

  it('should pad when given fewer than three decimals', () => {
    expect(parseQuantity('1.5')).toBe(1500n);
  });

  it('should scale a whole number', () => {
    expect(parseQuantity('225')).toBe(225_000n);
  });

  it('should keep the sign when given a negative quantity', () => {
    expect(parseQuantity('-8')).toBe(-8000n);
  });

  it('should throw when given more than three decimals', () => {
    expect(() => parseQuantity('1.2345')).toThrow(MoneyError);
  });

  it('should throw when given a unit suffix', () => {
    expect(() => parseQuantity('12 kg')).toThrow(MoneyError);
  });
});

describe('serializeQuantity', () => {
  it('should always render three decimals', () => {
    expect(serializeQuantity(1500n)).toBe('1.500');
  });

  it('should render zero as 0.000', () => {
    expect(serializeQuantity(0n)).toBe('0.000');
  });

  it('should render a value below one unit with a leading zero', () => {
    expect(serializeQuantity(75n)).toBe('0.075');
  });

  it('should keep the sign when negative', () => {
    expect(serializeQuantity(-8000n)).toBe('-8.000');
  });

  it('should round-trip through parseQuantity without loss', () => {
    expect(parseQuantity(serializeQuantity(12_345n))).toBe(12_345n);
  });
});

describe('addRupiah and sumRupiah', () => {
  it('should return zero when given no values', () => {
    expect(addRupiah()).toBe(0n);
    expect(sumRupiah([])).toBe(0n);
  });

  it('should total the values when given several', () => {
    expect(addRupiah(1000n, 2000n, 3000n)).toBe(6000n);
    expect(sumRupiah([1000n, 2000n, 3000n])).toBe(6000n);
  });

  it('should subtract when given a negative value', () => {
    expect(addRupiah(1000n, -400n)).toBe(600n);
  });
});

describe('subtractRupiah', () => {
  it('should return the difference', () => {
    expect(subtractRupiah(27_612_000n, 612_000n)).toBe(27_000_000n);
  });

  it('should return a negative result when the subtrahend is larger', () => {
    expect(subtractRupiah(1000n, 2500n)).toBe(-1500n);
  });
});

describe('multiplyRupiahByQuantity', () => {
  it('should return an exact product when the result has no fraction', () => {
    // Rp15.500/kg x 2.000 kg
    expect(multiplyRupiahByQuantity(15_500n, 2000n)).toBe(31_000n);
  });

  it('should round half away from zero when the product lands on .5', () => {
    // Rp15.500/kg x 12.345 kg = 191347.5
    expect(multiplyRupiahByQuantity(15_500n, 12_345n)).toBe(191_348n);
  });

  it('should round down when the fraction is below half', () => {
    // Rp10.000/kg x 0.070 kg = 700 exactly; 0.0704 would be 704
    expect(multiplyRupiahByQuantity(10_000n, 70n)).toBe(700n);
    expect(multiplyRupiahByQuantity(1n, 499n)).toBe(0n);
  });

  it('should round up when the fraction is above half', () => {
    expect(multiplyRupiahByQuantity(1n, 501n)).toBe(1n);
  });

  it('should round away from zero for a negative product', () => {
    expect(multiplyRupiahByQuantity(15_500n, -12_345n)).toBe(-191_348n);
  });

  it('should return zero when the quantity is zero', () => {
    expect(multiplyRupiahByQuantity(15_500n, 0n)).toBe(0n);
  });

  it('should stay exact for a 3000-portion rice line', () => {
    // 75 g per portion x 3000 portions = 225 kg at Rp14.500/kg
    const quantity = parseQuantity('225');
    expect(multiplyRupiahByQuantity(14_500n, quantity)).toBe(3_262_500n);
  });
});

describe('basisPointsOfRupiah', () => {
  it('should return 20 percent when given 2000 basis points', () => {
    expect(basisPointsOfRupiah(27_612_000n, 2000n)).toBe(5_522_400n);
  });

  it('should round half away from zero', () => {
    expect(basisPointsOfRupiah(1n, 5000n)).toBe(1n);
  });

  it('should return zero when the amount is zero', () => {
    expect(basisPointsOfRupiah(0n, 2000n)).toBe(0n);
  });
});

describe('shareInBasisPoints', () => {
  it('should return the share when the part is a fifth of the total', () => {
    expect(shareInBasisPoints(2_000_000n, 10_000_000n)).toBe(2000n);
  });

  it('should return zero when the total is zero', () => {
    expect(shareInBasisPoints(0n, 0n)).toBe(0n);
  });

  it('should return 10000 when the part equals the total', () => {
    expect(shareInBasisPoints(5n, 5n)).toBe(10_000n);
  });

  it('should round a share that sits a rupiah above the cap back down to the cap', () => {
    // Rp5.522.401 of Rp27.612.000 is 20.0000036%, which rounds to 2000 bp.
    // This is exactly why a rule check must not use this function.
    expect(shareInBasisPoints(5_522_401n, 27_612_000n)).toBe(2000n);
  });
});

describe('exceedsShareCap', () => {
  it('should report no breach when the share is exactly at the cap', () => {
    expect(exceedsShareCap(5_522_400n, 27_612_000n, 2000n)).toBe(false);
  });

  it('should report a breach when the share is one rupiah above the cap', () => {
    // The case shareInBasisPoints rounds away.
    expect(exceedsShareCap(5_522_401n, 27_612_000n, 2000n)).toBe(true);
  });

  it('should report no breach when the share is below the cap', () => {
    expect(exceedsShareCap(1_000_000n, 27_612_000n, 2000n)).toBe(false);
  });

  it('should report no breach when the total is zero', () => {
    expect(exceedsShareCap(0n, 0n, 2000n)).toBe(false);
  });

  it('should report a breach when one supplier holds everything', () => {
    expect(exceedsShareCap(27_612_000n, 27_612_000n, 2000n)).toBe(true);
  });
});

describe('isWithinRupiahTolerance', () => {
  it('should accept a difference inside the tolerance', () => {
    // 2% of Rp1.000.000 is Rp20.000
    expect(isWithinRupiahTolerance(1_000_000n, 1_019_000n, 200n)).toBe(true);
  });

  it('should reject a difference outside the tolerance', () => {
    expect(isWithinRupiahTolerance(1_000_000n, 1_021_000n, 200n)).toBe(false);
  });

  it('should accept an exact match with zero tolerance', () => {
    expect(isWithinRupiahTolerance(1000n, 1000n, 0n)).toBe(true);
  });

  it('should reject any difference when tolerance is zero', () => {
    expect(isWithinRupiahTolerance(1000n, 1001n, 0n)).toBe(false);
  });

  it('should treat the difference symmetrically', () => {
    expect(isWithinRupiahTolerance(1_000_000n, 981_000n, 200n)).toBe(true);
    expect(isWithinRupiahTolerance(1_000_000n, 979_000n, 200n)).toBe(false);
  });
});

describe('basisPointsOfQuantity', () => {
  it('should return the shrinkage share of a quantity', () => {
    // 250 bp of 75.000 kg = 1.875 kg
    expect(basisPointsOfQuantity(75_000n, 250n)).toBe(1875n);
  });

  it('should round half up rather than truncate a gram away', () => {
    // 1 bp of 5.000 kg = 0.0005 kg, which rounds to one gram.
    expect(basisPointsOfQuantity(5000n, 1n)).toBe(1n);
  });

  it('should return nothing when there is no shrinkage', () => {
    expect(basisPointsOfQuantity(75_000n, 0n)).toBe(0n);
  });
});

describe('convertGramsToKilograms', () => {
  it('should convert grams to kilograms in thousandths', () => {
    // 75 g x 3000 portions = 225000 g = 225.000 kg
    expect(convertGramsToKilograms(225_000_000n)).toBe(225_000n);
  });

  it('should round half up so a half gram is not lost', () => {
    expect(convertGramsToKilograms(500n)).toBe(1n);
    expect(convertGramsToKilograms(499n)).toBe(0n);
  });

  it('should keep full precision past Number.MAX_SAFE_INTEGER', () => {
    expect(convertGramsToKilograms(9_007_199_254_740_993_000n)).toBe(9_007_199_254_740_993n);
  });
});

describe('subtractQuantityFloorZero', () => {
  it('should subtract stock from a requirement', () => {
    expect(subtractQuantityFloorZero(225_000n, 25_000n)).toBe(200_000n);
  });

  it('should return zero when stock already covers the requirement', () => {
    expect(subtractQuantityFloorZero(25_000n, 225_000n)).toBe(0n);
  });

  it('should return zero rather than a negative order', () => {
    expect(subtractQuantityFloorZero(0n, 1n)).toBe(0n);
  });
});
