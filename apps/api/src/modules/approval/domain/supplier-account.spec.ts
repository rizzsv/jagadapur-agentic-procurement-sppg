import { describe, expect, it } from '@jest/globals';

import { judgeAccount, type AccountVerdict } from './supplier-account.js';

describe('judgeAccount', () => {
  const changed = new Date('2026-12-28T03:00:00.000Z');

  it.each<[string, Parameters<typeof judgeAccount>, AccountVerdict]>([
    [
      'pertama kali dibayar',
      [{ currentHash: 'a', updatedAt: null, lastPaidHash: null }],
      'MATCHES',
    ],
    [
      'sama dengan yang terakhir dibayar',
      [{ currentHash: 'a', updatedAt: changed, lastPaidHash: 'a' }],
      'MATCHES',
    ],
    [
      'beda dari yang terakhir dibayar',
      [{ currentHash: 'b', updatedAt: null, lastPaidHash: 'a' }],
      'CHANGED',
    ],
    [
      'beda dari yang ditandatangani',
      [{ currentHash: 'b', updatedAt: null, lastPaidHash: 'b' }, 'a'],
      'CHANGED',
    ],
    [
      'pernah berubah, belum pernah dibayar',
      [{ currentHash: 'b', updatedAt: changed, lastPaidHash: null }],
      'UNVERIFIED',
    ],
    ['kosong', [{ currentHash: '', updatedAt: null, lastPaidHash: null }], 'UNVERIFIED'],
  ])('rekening %s', (_name, args, verdict) => {
    expect(judgeAccount(...args)).toBe(verdict);
  });
});
