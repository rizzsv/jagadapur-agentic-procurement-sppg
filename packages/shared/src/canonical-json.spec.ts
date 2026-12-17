import { describe, expect, it } from 'vitest';

import { CanonicalJsonError, canonicalJson } from './canonical-json.js';

describe('canonicalJson', () => {
  it('should sort object keys when given keys out of order', () => {
    expect(canonicalJson({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
  });

  it('should sort keys recursively', () => {
    const value = { outer: { z: 1, a: { y: 2, b: 3 } } };
    expect(canonicalJson(value)).toBe('{"outer":{"a":{"b":3,"y":2},"z":1}}');
  });

  it('should produce identical output when the same payload is built in a different key order', () => {
    const first = {
      supplierId: 'ckx1',
      total: 27_612_000n,
      lines: [{ qty: '1.500', sku: 'beras' }],
    };
    const second = {
      lines: [{ sku: 'beras', qty: '1.500' }],
      total: 27_612_000n,
      supplierId: 'ckx1',
    };
    expect(canonicalJson(first)).toBe(canonicalJson(second));
  });

  it('should render money as a quoted string when given a bigint', () => {
    expect(canonicalJson({ total: 27_612_000n })).toBe('{"total":"27612000"}');
  });

  it('should change the output when one rupiah changes', () => {
    const before = canonicalJson({ total: 27_612_000n });
    const after = canonicalJson({ total: 27_612_001n });
    expect(before).not.toBe(after);
  });

  it('should drop undefined properties', () => {
    expect(canonicalJson({ a: 1, b: undefined })).toBe('{"a":1}');
  });

  it('should drop undefined items from an array', () => {
    expect(canonicalJson([1, undefined, 2])).toBe('[1,2]');
  });

  it('should keep null, which carries meaning', () => {
    expect(canonicalJson({ reason: null })).toBe('{"reason":null}');
  });

  it('should preserve array order, which is part of the payload', () => {
    expect(canonicalJson(['b', 'a'])).toBe('["b","a"]');
    expect(canonicalJson(['b', 'a'])).not.toBe(canonicalJson(['a', 'b']));
  });

  it('should render a date as ISO-8601 UTC', () => {
    const value = new Date('2026-12-17T12:30:00.000Z');
    expect(canonicalJson({ createdAt: value })).toBe('{"createdAt":"2026-12-17T12:30:00.000Z"}');
  });

  it('should render the same string for two dates at the same instant in different zones', () => {
    const utc = new Date('2026-12-17T12:30:00.000Z');
    const wib = new Date('2026-12-17T19:30:00.000+07:00');
    expect(canonicalJson(utc)).toBe(canonicalJson(wib));
  });

  it('should emit no whitespace', () => {
    expect(canonicalJson({ a: [1, 2], b: 'x' })).not.toMatch(/\s/);
  });

  it('should escape quotes inside strings', () => {
    expect(canonicalJson({ note: 'kata "kunci"' })).toBe('{"note":"kata \\"kunci\\""}');
  });

  it('should handle an empty object and an empty array', () => {
    expect(canonicalJson({})).toBe('{}');
    expect(canonicalJson([])).toBe('[]');
  });

  it('should render booleans', () => {
    expect(canonicalJson({ isLocal: true, isBlocked: false })).toBe(
      '{"isBlocked":false,"isLocal":true}',
    );
  });

  it('should distinguish a numeric 1 from a string "1"', () => {
    expect(canonicalJson({ v: 1 })).not.toBe(canonicalJson({ v: '1' }));
  });

  it('should throw when the root value is undefined', () => {
    expect(() => canonicalJson(undefined)).toThrow(CanonicalJsonError);
  });

  it('should throw when given NaN', () => {
    expect(() => canonicalJson({ v: Number.NaN })).toThrow(CanonicalJsonError);
  });

  it('should throw when given Infinity', () => {
    expect(() => canonicalJson({ v: Number.POSITIVE_INFINITY })).toThrow(CanonicalJsonError);
  });

  it('should throw when given an integer beyond the safe range', () => {
    expect(() => canonicalJson({ v: 2 ** 53 })).toThrow(CanonicalJsonError);
  });

  it('should throw when given an invalid date', () => {
    expect(() => canonicalJson({ v: new Date('not a date') })).toThrow(CanonicalJsonError);
  });

  it('should carry a stable error code', () => {
    try {
      canonicalJson(undefined);
      expect.unreachable('canonicalJson should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(CanonicalJsonError);
      expect((error as CanonicalJsonError).code).toBe('UNDEFINED_ROOT');
    }
  });
});
