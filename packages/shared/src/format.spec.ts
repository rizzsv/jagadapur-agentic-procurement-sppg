import { describe, expect, it } from 'vitest';

import {
  formatQuantity,
  formatBasisPoints,
  formatRupiah,
  formatShortHash,
  formatWib,
  formatWibDate,
} from './format.js';
import { parseQuantity } from './money.js';

describe('formatBasisPoints', () => {
  it.each([
    ['2200', '22%'],
    ['23', '0,23%'],
    ['499', '4,99%'],
    ['1050', '10,5%'],
    ['0', '0%'],
  ])('should render %s as %s', (points, expected) => {
    expect(formatBasisPoints(points)).toBe(expected);
  });
});

describe('formatRupiah', () => {
  it('should group thousands with dots when given a bigint', () => {
    expect(formatRupiah(27_612_000n)).toBe('Rp27.612.000');
  });

  it('should accept the string the API sends', () => {
    expect(formatRupiah('27612000')).toBe('Rp27.612.000');
  });

  it('should render zero', () => {
    expect(formatRupiah(0n)).toBe('Rp0');
  });

  it('should put the sign before the currency marker when negative', () => {
    expect(formatRupiah(-1_500_000n)).toBe('-Rp1.500.000');
  });

  it('should keep full precision beyond Number.MAX_SAFE_INTEGER', () => {
    expect(formatRupiah('9007199254740993')).toBe('Rp9.007.199.254.740.993');
  });

  it('should throw when the string is not a rupiah amount', () => {
    expect(() => formatRupiah('1500.5')).toThrow();
  });
});

describe('formatQuantity', () => {
  it('should trim trailing zeros and use a comma separator', () => {
    expect(formatQuantity(parseQuantity('1.500'), 'kg')).toBe('1,5 kg');
  });

  it('should drop the decimal part when the quantity is whole', () => {
    expect(formatQuantity(parseQuantity('225'), 'kg')).toBe('225 kg');
  });

  it('should keep all three decimals when they are significant', () => {
    expect(formatQuantity(parseQuantity('12.345'), 'kg')).toBe('12,345 kg');
  });

  it('should group thousands', () => {
    expect(formatQuantity(parseQuantity('3000'), 'butir')).toBe('3.000 butir');
  });

  it('should render zero without decimals', () => {
    expect(formatQuantity(0n, 'liter')).toBe('0 liter');
  });
});

describe('formatWib', () => {
  it('should shift a UTC instant into WIB', () => {
    // 12:30 UTC is 19:30 WIB
    expect(formatWib(new Date('2026-12-17T12:30:00.000Z'))).toContain('19.30');
  });

  it('should append the WIB marker', () => {
    expect(formatWib('2026-12-17T12:30:00.000Z')).toMatch(/WIB$/);
  });

  it('should render a date that crosses midnight in WIB on the next day', () => {
    // 18:00 UTC on 17 Dec is 01:00 WIB on 18 Dec
    expect(formatWib('2026-12-17T18:00:00.000Z')).toContain('18');
  });

  it('should throw when given an unparseable string', () => {
    expect(() => formatWib('bukan tanggal')).toThrow(TypeError);
  });
});

describe('formatWibDate', () => {
  it('should render the date without a time', () => {
    expect(formatWibDate('2026-12-17T12:30:00.000Z')).not.toMatch(/\d{2}[.:]\d{2}/);
  });

  it('should throw when given an unparseable string', () => {
    expect(() => formatWibDate('bukan tanggal')).toThrow(TypeError);
  });
});

describe('formatShortHash', () => {
  it('should return the first eight characters', () => {
    expect(formatShortHash('a1b2c3d4e5f6')).toBe('a1b2c3d4');
  });

  it('should return the whole string when it is shorter than eight characters', () => {
    expect(formatShortHash('a1b2')).toBe('a1b2');
  });
});
