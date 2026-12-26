import { describe, expect, it } from '@jest/globals';

import { scopeArgsToRun } from './run-dates.js';

const DAY = '2027-01-04';
const ONE_DAY = [DAY];
/** Out of order and with a gap, as a goal may name them. */
const TWO_DAYS = ['2027-01-06', '2027-01-04'];

describe('scopeArgsToRun: tanggal kosong', () => {
  it.each(['compute_requirements', 'allocate_suppliers'] as const)(
    'mengisi serviceDates %s dari run',
    (tool) => {
      expect(scopeArgsToRun(tool, {}, ONE_DAY)).toEqual({
        ok: true,
        args: { serviceDates: [DAY] },
      });
      expect(scopeArgsToRun(tool, {}, TWO_DAYS)).toEqual({
        ok: true,
        args: { serviceDates: ['2027-01-04', '2027-01-06'] },
      });
    },
  );

  it.each([undefined, null, { serviceDates: null }, { serviceDates: [] }])(
    'menganggap %j sebagai tanggal kosong',
    (args) => {
      expect(scopeArgsToRun('allocate_suppliers', args, ONE_DAY)).toEqual({
        ok: true,
        args: { serviceDates: [DAY] },
      });
    },
  );

  it('mengisi rentang get_menu_plan dengan hari pertama dan terakhir run', () => {
    expect(scopeArgsToRun('get_menu_plan', {}, TWO_DAYS)).toEqual({
      ok: true,
      args: { startDate: '2027-01-04', endDate: '2027-01-06' },
    });
    expect(scopeArgsToRun('get_menu_plan', { startDate: '2027-01-06' }, TWO_DAYS)).toEqual({
      ok: true,
      args: { startDate: '2027-01-06', endDate: '2027-01-06' },
    });
  });

  it('mengisi tanggal harga acuan hanya kalau run punya satu hari', () => {
    const args = { ingredientCode: 'BERAS-PREMIUM', kind: 'HET' };

    expect(scopeArgsToRun('get_reference_price', args, ONE_DAY)).toEqual({
      ok: true,
      args: { ...args, date: DAY },
    });
    // One price has one date, and nothing says which of two days was meant.
    expect(scopeArgsToRun('get_reference_price', args, TWO_DAYS)).toEqual({ ok: true, args });
  });
});

describe('scopeArgsToRun: tanggal dari model', () => {
  it('membiarkan tanggal yang ada di run, termasuk sebagian harinya', () => {
    const args = { serviceDates: ['2027-01-06'] };

    expect(scopeArgsToRun('allocate_suppliers', args, TWO_DAYS)).toEqual({ ok: true, args });
  });

  it.each([
    ['compute_requirements', { serviceDates: [DAY, '2027-01-05'] }],
    ['allocate_suppliers', { serviceDates: ['2027-01-05'] }],
    ['get_menu_plan', { startDate: DAY, endDate: '2027-01-05' }],
    ['get_menu_plan', { endDate: '2027-01-05' }],
    ['get_reference_price', { ingredientCode: 'A', kind: 'HET', date: '2027-01-05' }],
  ] as const)('menolak %s dengan tanggal di luar run', (tool, args) => {
    expect(scopeArgsToRun(tool, args, ONE_DAY)).toEqual({ ok: false, outside: ['2027-01-05'] });
  });

  it('menyerahkan argumen yang bentuknya salah ke validasi tool', () => {
    // INVALID_ARGUMENTS says what is wrong with these; a date refusal would not.
    for (const args of [{ serviceDates: ['04/01/2027'] }, { serviceDates: DAY }, 'besok']) {
      expect(scopeArgsToRun('compute_requirements', args, ONE_DAY)).toEqual({ ok: true, args });
    }
  });
});

describe('scopeArgsToRun: yang tidak berubah', () => {
  it.each([[null], [[]]])('run tanpa tanggal (%j) meneruskan argumen apa adanya', (runDates) => {
    for (const args of [undefined, {}, { serviceDates: ['2027-01-09'] }]) {
      expect(scopeArgsToRun('allocate_suppliers', args, runDates)).toEqual({ ok: true, args });
    }
  });

  it('tool tanpa argumen tanggal tidak disentuh', () => {
    expect(scopeArgsToRun('collect_quotes', {}, ONE_DAY)).toEqual({ ok: true, args: {} });
    expect(scopeArgsToRun('check_compliance', { phase: 'SOURCE' }, ONE_DAY)).toEqual({
      ok: true,
      args: { phase: 'SOURCE' },
    });
  });
});
