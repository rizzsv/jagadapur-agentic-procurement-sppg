import { describe, expect, it } from '@jest/globals';

import { findUncoveredIngredients, quotesIncompleteError } from './quote-coverage.js';
import type { QuoteInput } from './quotes.js';

const AS_OF = new Date('2027-01-04T03:00:00.000Z');

function quote(ingredientCode: string, overrides: Partial<QuoteInput> = {}): QuoteInput {
  return {
    id: `q-${ingredientCode}`,
    status: 'RECEIVED',
    supplierId: 'sup-1',
    supplierCode: 'SUP-001',
    supplierName: 'Pemasok uji',
    supplierIsLocal: true,
    supplierIsActive: true,
    ingredientId: `ing-${ingredientCode}`,
    ingredientCode,
    unit: 'KG',
    unitPriceRupiah: 10_000n,
    quantityAvailableMilli: 5_000n,
    validUntil: null,
    supplierNote: null,
    ...overrides,
  };
}

describe('findUncoveredIngredients', () => {
  it('menyebut bahan yang belum pernah ditanyakan, terurut dan tanpa ganda', () => {
    expect(
      findUncoveredIngredients(['TELUR', 'BERAS', 'AYAM', 'TELUR'], [quote('BERAS')], AS_OF),
    ).toEqual(['AYAM', 'TELUR']);
  });

  it('menganggap pemasok yang menolak atau belum menjawab sebagai sudah ditanya', () => {
    // Nothing further can be asked today; refusing again would be a loop with
    // no way out.
    const quotes = [
      quote('BERAS', { status: 'REJECTED', unitPriceRupiah: null }),
      quote('AYAM', { status: 'REQUESTED', unitPriceRupiah: null }),
    ];

    expect(findUncoveredIngredients(['BERAS', 'AYAM'], quotes, AS_OF)).toEqual([]);
  });

  it('tidak menghitung harga yang masa berlakunya sudah lewat', () => {
    const stale = quote('BERAS', { validUntil: new Date('2027-01-03T00:00:00.000Z') });

    expect(findUncoveredIngredients(['BERAS'], [stale], AS_OF)).toEqual(['BERAS']);
  });
});

describe('quotesIncompleteError', () => {
  it('menyebut kode yang kurang dan langkah berikutnya', () => {
    const error = quotesIncompleteError(['AYAM', 'TELUR'], ['2027-01-04']);

    expect(error.code).toBe('QUOTES_INCOMPLETE');
    expect(error.message).toContain('AYAM, TELUR');
    expect(error.message).toContain('request_quotes');
    expect(error.message).toContain('collect_quotes');
  });

  it('menyebut tanggal yang dihitung dan membatasi pertanyaan ke tanggal itu', () => {
    // The live run of 26 December read a refusal without a date as "ask for
    // everything", and widened one day to ten.
    const { message } = quotesIncompleteError(['AYAM'], ['2027-01-04', '2027-01-05']);

    expect(message).toContain('1 bahan untuk tanggal layanan 2027-01-04, 2027-01-05 belum punya');
    expect(message).toContain('hanya bahan untuk tanggal itu');
  });

  it('menyebut seluruh periode kalau tidak ada tanggal yang dibatasi', () => {
    const { message } = quotesIncompleteError(['AYAM'], undefined);

    expect(message).toContain('1 bahan untuk seluruh periode berjalan belum punya');
    expect(message).not.toContain('tanggal itu');
  });

  it('memuat paling banyak dua puluh kode dan menyebut sisanya', () => {
    const codes = Array.from({ length: 23 }, (_value, index) => `BAHAN-${String(index + 10)}`);

    const { message } = quotesIncompleteError(codes, undefined);

    expect(message.match(/BAHAN-\d+/g)).toHaveLength(20);
    expect(message).toContain('Masih ada 3 bahan lain');
  });
});
