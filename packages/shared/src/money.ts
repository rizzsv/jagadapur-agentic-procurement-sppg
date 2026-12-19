/**
 * Money and quantity arithmetic.
 *
 * Money is `bigint` rupiah with no decimals (DATA.md §1). Quantities are
 * `Decimal(12,3)`, carried here as `bigint` thousandths ("milli units") so that
 * every operation stays exact. `number` is never used for either: a rupiah lost
 * to floating point is a rupiah that fails reconciliation (R7).
 *
 * Pure module: no I/O, no clock, no Prisma (ARCHITECTURE.md §3).
 */

/** Thousandths of a unit, e.g. 1500 means 1.500 kg. */
export const QUANTITY_SCALE = 1000n;

/** Decimal places Prisma stores for a quantity, per DATA.md §1. */
export const QUANTITY_DECIMALS = 3;

export class MoneyError extends Error {
  public readonly code: string;

  public constructor(code: string, message: string) {
    super(message);
    this.name = 'MoneyError';
    this.code = code;
  }
}

const RUPIAH_PATTERN = /^-?\d+$/;
const QUANTITY_PATTERN = /^-?\d+(\.\d{1,3})?$/;

/**
 * Parses a rupiah amount that arrived as a JSON string (BACKEND.md §2.4).
 * Rejects anything with a decimal part: rupiah has none.
 */
export function parseRupiah(value: string): bigint {
  if (!RUPIAH_PATTERN.test(value)) {
    throw new MoneyError('INVALID_RUPIAH', `Bukan nominal rupiah yang sah: ${value}`);
  }
  return BigInt(value);
}

/** Serialises rupiah for JSON. Always a string, never a number. */
export function serializeRupiah(value: bigint): string {
  return value.toString();
}

/**
 * Parses a quantity like "12.345" into thousandths. More than 3 decimals is an
 * error rather than a silent truncation, so a bad unit conversion surfaces at
 * the boundary instead of inside a PO total.
 */
export function parseQuantity(value: string): bigint {
  if (!QUANTITY_PATTERN.test(value)) {
    throw new MoneyError(
      'INVALID_QUANTITY',
      `Jumlah harus angka dengan maksimal ${String(QUANTITY_DECIMALS)} desimal: ${value}`,
    );
  }
  const negative = value.startsWith('-');
  const [whole = '0', fraction = ''] = value.replace('-', '').split('.');
  const padded = fraction.padEnd(QUANTITY_DECIMALS, '0');
  const magnitude = BigInt(whole) * QUANTITY_SCALE + BigInt(padded);
  return negative ? -magnitude : magnitude;
}

/** Renders thousandths back to a fixed 3-decimal string, for Prisma and JSON. */
export function serializeQuantity(milli: bigint): string {
  const negative = milli < 0n;
  const magnitude = negative ? -milli : milli;
  const whole = magnitude / QUANTITY_SCALE;
  const fraction = (magnitude % QUANTITY_SCALE).toString().padStart(QUANTITY_DECIMALS, '0');
  return `${negative ? '-' : ''}${whole.toString()}.${fraction}`;
}

export function addRupiah(...values: readonly bigint[]): bigint {
  return values.reduce((total, value) => total + value, 0n);
}

export function subtractRupiah(minuend: bigint, subtrahend: bigint): bigint {
  return minuend - subtrahend;
}

export function sumRupiah(values: Iterable<bigint>): bigint {
  let total = 0n;
  for (const value of values) {
    total += value;
  }
  return total;
}

/**
 * Divides and rounds half away from zero, which is how a receipt rounds.
 * Banker's rounding would quietly bias totals across hundreds of PO lines.
 */
function divideRoundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) {
    throw new MoneyError('DIVISION_BY_ZERO', 'Pembagi tidak boleh nol');
  }
  const negative = numerator < 0n !== denominator < 0n;
  const absNumerator = numerator < 0n ? -numerator : numerator;
  const absDenominator = denominator < 0n ? -denominator : denominator;
  const quotient = absNumerator / absDenominator;
  const remainder = absNumerator % absDenominator;
  const rounded = remainder * 2n >= absDenominator ? quotient + 1n : quotient;
  return negative ? -rounded : rounded;
}

/**
 * Line total = unit price x quantity, rounded to whole rupiah.
 * Example: Rp15.500/kg x 12.345 kg = Rp191.348 (191347.5 rounds up).
 */
export function multiplyRupiahByQuantity(unitPriceRupiah: bigint, quantityMilli: bigint): bigint {
  return divideRoundHalfUp(unitPriceRupiah * quantityMilli, QUANTITY_SCALE);
}

/**
 * Rupiah per unit, rounded half away from zero: `amount / divisor`.
 *
 * Exported so R5 and R6 can report a cost per portion without a second
 * rounding helper of their own. Their *decisions* never divide — they compare
 * `cost` against `budget x portions`, which is exact — but the figure on the
 * approval card has to be a whole rupiah, and it has to round the way every
 * other rupiah in the system rounds.
 */
export function divideRupiahRoundHalfUp(amountRupiah: bigint, divisor: bigint): bigint {
  return divideRoundHalfUp(amountRupiah, divisor);
}

/** Grams in one kilogram, for menu grammage that is stored in grams. */
const GRAMS_PER_KILOGRAM = 1000n;

/**
 * Share of a quantity in basis points, rounded half up. The quantity twin of
 * `basisPointsOfRupiah`, used for shrinkage: 250 bp of 75.000 kg is 1.875 kg
 * (F1, `Ingredient.shrinkageBasisPoints`).
 */
export function basisPointsOfQuantity(quantityMilli: bigint, basisPoints: bigint): bigint {
  return divideRoundHalfUp(quantityMilli * basisPoints, 10_000n);
}

/**
 * Converts a quantity expressed in grams to one expressed in kilograms, both in
 * thousandths. Rounds half up, so 1 g of a 0.0005 kg remainder lands on a whole
 * gram instead of disappearing.
 *
 * Multiply by the number of portions *before* converting: one rounding at the
 * end of the sum is exact where a rounding per portion is not.
 */
export function convertGramsToKilograms(gramsMilli: bigint): bigint {
  return divideRoundHalfUp(gramsMilli, GRAMS_PER_KILOGRAM);
}

/**
 * `minuend - subtrahend`, never below zero. A requirement already covered by
 * stock is a shortfall of nothing, not a negative order (F1).
 */
export function subtractQuantityFloorZero(minuend: bigint, subtrahend: bigint): bigint {
  const difference = minuend - subtrahend;
  return difference < 0n ? 0n : difference;
}

/** Share of an amount in basis points: 2000 bp = 20% (R2 supplier share cap). */
export function basisPointsOfRupiah(amount: bigint, basisPoints: bigint): bigint {
  return divideRoundHalfUp(amount * basisPoints, 10_000n);
}

/**
 * Share of `part` in `total`, in basis points, rounded half up.
 * Returns 0 when the total is zero: an empty period has no concentration.
 */
export function shareInBasisPoints(part: bigint, total: bigint): bigint {
  if (total === 0n) {
    return 0n;
  }
  return divideRoundHalfUp(part * 10_000n, total);
}

export function isWithinRupiahTolerance(
  expected: bigint,
  actual: bigint,
  toleranceBasisPoints: bigint,
): boolean {
  const difference = expected > actual ? expected - actual : actual - expected;
  const allowed = basisPointsOfRupiah(expected < 0n ? -expected : expected, toleranceBasisPoints);
  return difference <= allowed;
}

/**
 * Whether `part` exceeds `capBasisPoints` of `total`, compared exactly.
 *
 * Use this for a rule check, never `shareInBasisPoints`: that one rounds, so a
 * share of 20.0000036% still reports as 2000 bp and a breach of the R2 cap by
 * one rupiah would read as compliant. Cross-multiplying avoids the rounding
 * entirely. A zero total cannot be exceeded.
 */
export function exceedsShareCap(part: bigint, total: bigint, capBasisPoints: bigint): boolean {
  if (total <= 0n) {
    return false;
  }
  return part * 10_000n > total * capBasisPoints;
}
