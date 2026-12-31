import { describe, expect, it } from '@jest/globals';

import { readClaimTargets } from './claim-run.js';
import { findGateMisuse, findGoalRefusal, isToolOfRun } from './run-kind.js';

const PO = 'PO-2026-12-0007';
const CLAIM = `Tindak lanjuti barang kurang ${PO}`;
const PAY = 'Bayar tagihan INV-SUP-BUAH-10-0021.';
const SHOP = 'Siapkan belanja untuk 4 Januari 2027.';

describe('readClaimTargets', () => {
  it.each([
    CLAIM,
    `Tindak lanjuti barang kurang ${PO.toLowerCase()}.`,
    `Retur barang rusak dari ${PO}, ${PO}`,
    `Ajukan klaim untuk ${PO}`,
    `Potong tagihan pemasok untuk ${PO}`,
    `Ayam ${PO} kurang 8 kg`,
  ])('membaca nomor PO dari "%s"', (goal) => {
    expect(readClaimTargets(goal)).toEqual([PO]);
  });

  it.each(['Tindak lanjuti barang kurang.', 'Ajukan klaim ke pemasok.', 'Retur ayam kemarin.'])(
    'mengenali klaim tanpa nomor PO: "%s"',
    (goal) => {
      expect(readClaimTargets(goal)).toEqual([]);
    },
  );

  it.each([
    SHOP,
    PAY,
    'Siapkan belanja untuk bahan yang kurang.',
    'Siapkan belanja, jangan sampai ada barang rusak.',
    'Beli bahan yang kurang untuk 4 Januari 2027.',
    `Periksa ${PO}.`,
  ])('tidak menganggap "%s" sebagai klaim', (goal) => {
    expect(readClaimTargets(goal)).toBeNull();
  });
});

describe('findGoalRefusal', () => {
  it('menerima satu PO, satu pembayaran, atau belanja', () => {
    for (const goal of [CLAIM, PAY, SHOP]) {
      expect(findGoalRefusal(goal)).toBeNull();
    }
  });

  it.each([
    ['klaim tanpa nomor PO', 'Tindak lanjuti barang kurang.', 'Tindak lanjuti barang kurang PO-…'],
    ['klaim untuk dua PO', `${CLAIM} dan PO-2026-12-0011`, 'satu PO'],
    ['klaim dan pembayaran sekaligus', `${CLAIM}, lalu ${PAY}`, 'Pisahkan'],
    ['retur tanpa PO dan pembayaran', `Retur ayam, lalu ${PAY}`, 'Pisahkan'],
    ['pembayaran tanpa nomor tagihan', 'Bayar semua tagihan pemasok.', 'nomor tagihan'],
  ])('menolak %s', (_name, goal, message) => {
    expect(findGoalRefusal(goal)).toContain(message);
  });
});

describe('findGateMisuse', () => {
  const ask = (gate: string, ...targetIds: string[]) => ({ gate, targetIds });

  it.each([
    [CLAIM, ask('G3', PO)],
    [CLAIM, ask('G3', PO.toLowerCase())],
    [`Ajukan klaim ${PO} untuk penerimaan seed-gr-1`, ask('G3', 'seed-gr-1')],
    [PAY, ask('G4', 'INV-SUP-BUAH-10-0021')],
    [SHOP, ask('G1')],
  ])('mengizinkan "%s" dengan %j', (goal, args) => {
    expect(findGateMisuse(goal, args)).toBeNull();
  });

  it.each([
    [CLAIM, ask('G4', 'INV-1')],
    [CLAIM, ask('G1')],
    [CLAIM, ask('G3')],
    [CLAIM, ask('G3', 'PO-LAIN-1')],
    // Bagian dari nomor yang disebut bukan nomor yang disebut.
    [CLAIM, ask('G3', 'PO-2026-12-000')],
    [PAY, ask('G3', PO)],
    [SHOP, ask('G3', PO)],
    [SHOP, ask('G4', 'INV-1')],
  ])('menolak "%s" dengan %j', (goal, args) => {
    expect(findGateMisuse(goal, args)).not.toBeNull();
  });
});

it('memberi tiap run hanya tool eksternalnya sendiri di SETTLE', () => {
  expect(isToolOfRun(CLAIM, 'propose_return')).toBe(true);
  expect(isToolOfRun(CLAIM, 'schedule_payment')).toBe(false);
  expect(isToolOfRun(PAY, 'schedule_payment')).toBe(true);
  expect(isToolOfRun(PAY, 'propose_return')).toBe(false);
  expect(isToolOfRun(CLAIM, 'request_approval')).toBe(true);
  expect(isToolOfRun(SHOP, 'send_purchase_orders')).toBe(true);
});
