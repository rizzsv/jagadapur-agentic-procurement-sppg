/**
 * Label matching (R4, R9).
 *
 * The behaviour most likely to be got wrong in a later edit, because it is the
 * one place a rule is deliberately generous: these tests pin both what must
 * match and what must not.
 */

import { describe, expect, it } from '@jest/globals';

import { findMatchingLabel, labelMatchesAny, normalizeLabel } from './matching.js';

describe('normalizeLabel', () => {
  it.each([
    ['MinyaKita 1L', 'minyakita 1l', 'minyakita1l'],
    ['LPG-3KG', 'lpg 3kg', 'lpg3kg'],
    ['  beras   SPHP  ', 'beras sphp', 'berassphp'],
    ['Minyak_goreng/2L', 'minyak goreng 2l', 'minyakgoreng2l'],
  ])(
    'should normalise %s to both forms when the text carries punctuation',
    (input, spaced, compact) => {
      expect(normalizeLabel(input)).toStrictEqual({ spaced, compact });
    },
  );
});

describe('labelMatchesAny', () => {
  it('should match a commodity code when only punctuation differs', () => {
    expect(labelMatchesAny('Minyakita', ['MINYAKITA-1L'])).toBe(true);
  });

  it('should match a listing name that hides the label inside a longer name', () => {
    expect(labelMatchesAny('Minyakita', ['minyak goreng minyakita'])).toBe(true);
  });

  it('should match through the compact form when the label has spaces the code does not', () => {
    // "LPG 3 kg" is not a substring of "lpg 3kg"; "lpg3kg" is a substring of
    // "lpg3kg", which is why both forms are compared.
    expect(labelMatchesAny('LPG 3 kg', ['LPG-3KG'])).toBe(true);
  });

  it('should not match a different commodity in the same category', () => {
    expect(labelMatchesAny('Minyakita', ['MINYAK-GORENG-2L', 'Minyak goreng sawit'])).toBe(false);
  });

  it('should not match a larger cylinder when the label names the 3 kg one', () => {
    expect(labelMatchesAny('LPG 3 kg', ['LPG-12KG', 'Tabung LPG 12 kg'])).toBe(false);
  });

  it('should ignore a null candidate when the line carries no listing name', () => {
    expect(labelMatchesAny('Minyakita', [null])).toBe(false);
  });

  it('should match nothing when the label normalises to empty', () => {
    expect(labelMatchesAny('  -- ', ['MINYAKITA-1L'])).toBe(false);
  });

  it('should ignore an empty candidate', () => {
    expect(labelMatchesAny('beras', [''])).toBe(false);
  });
});

describe('findMatchingLabel', () => {
  it('should return the label that matched so the finding can name it', () => {
    expect(findMatchingLabel(['Minyakita', 'LPG 3 kg'], ['Tabung LPG-3KG subsidi'])).toBe(
      'LPG 3 kg',
    );
  });

  it('should return the first matching label when several apply', () => {
    expect(findMatchingLabel(['beras', 'beras SPHP'], ['BERAS-SPHP'])).toBe('beras');
  });

  it('should return null when no label applies', () => {
    expect(findMatchingLabel(['Minyakita'], ['BAWANG-MERAH', 'Bawang merah'])).toBeNull();
  });
});
