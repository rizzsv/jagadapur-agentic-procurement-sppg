/**
 * Canonical JSON for approval hashing (ADR-003).
 *
 * The rule that matters: the same payload must always produce the same bytes,
 * and any change at all must produce different bytes. One rupiah of difference
 * has to break the hash, otherwise G1/G3/G4 can be walked around.
 *
 * Shape, per ADR-003 and BACKEND.md §6:
 *  - object keys sorted, recursively
 *  - `undefined` dropped, in objects and arrays alike
 *  - money as a decimal string, never a JSON number
 *  - dates as ISO-8601 UTC with milliseconds
 *  - no whitespace
 *
 * Pure module: no I/O, no clock. The hash itself lives in the API, because it
 * needs node:crypto and the browser only ever displays it.
 */

export class CanonicalJsonError extends Error {
  public readonly code: string;

  public constructor(code: string, message: string) {
    super(message);
    this.name = 'CanonicalJsonError';
    this.code = code;
  }
}

export type CanonicalValue =
  | string
  | number
  | bigint
  | boolean
  | null
  | undefined
  | Date
  | readonly CanonicalValue[]
  | { readonly [key: string]: CanonicalValue };

function assertFiniteNumber(value: number): void {
  if (!Number.isFinite(value)) {
    throw new CanonicalJsonError(
      'NON_FINITE_NUMBER',
      'NaN dan Infinity tidak bisa dijadikan JSON kanonik',
    );
  }
  if (!Number.isSafeInteger(value) && Number.isInteger(value)) {
    throw new CanonicalJsonError(
      'UNSAFE_INTEGER',
      'Bilangan bulat di luar rentang aman: kirim sebagai string bigint',
    );
  }
}

/**
 * Serialises a value to its canonical form.
 *
 * `bigint` becomes a quoted decimal string, which is also how money crosses the
 * wire (BACKEND.md §2.4), so the hash the browser sees matches the hash the
 * executor recomputes.
 */
export function canonicalJson(value: CanonicalValue): string {
  if (value === undefined) {
    throw new CanonicalJsonError('UNDEFINED_ROOT', 'Nilai undefined tidak punya bentuk kanonik');
  }
  return stringify(value);
}

function stringify(value: CanonicalValue): string {
  if (value === null) {
    return 'null';
  }

  switch (typeof value) {
    case 'string':
      return JSON.stringify(value);
    case 'boolean':
      return value ? 'true' : 'false';
    case 'bigint':
      return JSON.stringify(value.toString());
    case 'number':
      assertFiniteNumber(value);
      return JSON.stringify(value);
    default:
      break;
  }

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw new CanonicalJsonError('INVALID_DATE', 'Tanggal tidak sah tidak bisa dihash');
    }
    return JSON.stringify(value.toISOString());
  }

  if (Array.isArray(value)) {
    const items = value
      .filter((item): item is CanonicalValue => item !== undefined)
      .map((item) => stringify(item));
    return `[${items.join(',')}]`;
  }

  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, CanonicalValue>)
      .filter((entry): entry is [string, CanonicalValue] => entry[1] !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${stringify(item)}`);
    return `{${entries.join(',')}}`;
  }

  throw new CanonicalJsonError(
    'UNSUPPORTED_TYPE',
    `Tipe tidak didukung untuk JSON kanonik: ${typeof value}`,
  );
}
