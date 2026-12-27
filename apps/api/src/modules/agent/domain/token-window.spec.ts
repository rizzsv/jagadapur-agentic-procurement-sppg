import { describe, expect, it } from '@jest/globals';

import { TOKEN_WINDOW_MS, TokenWindow } from './token-window.js';

const BUDGET = 200_000;

describe('jendela token per menit', () => {
  it('tidak menahan giliran selama masih muat, tepat di batas sekalipun', () => {
    const window = new TokenWindow();
    expect(window.waitForRoomMs(BUDGET, BUDGET, 0)).toBe(0);

    window.add(150_000, 0);
    expect(window.waitForRoomMs(50_000, BUDGET, 1_000)).toBe(0);
  });

  it('menunggu sampai cukup banyak giliran lama keluar dari jendela, tidak lebih', () => {
    const window = new TokenWindow();
    window.add(80_000, 0);
    window.add(80_000, 10_000);
    window.add(30_000, 20_000);

    // 20.000 more is over by 10.000, and the first turn alone frees enough.
    expect(window.waitForRoomMs(20_000, BUDGET, 25_000)).toBe(35_000);
    // 100.000 more needs the second one gone too.
    expect(window.waitForRoomMs(100_000, BUDGET, 25_000)).toBe(45_000);
  });

  it('menahan permintaan yang melewati jumlah per menit, sampai yang terlama keluar', () => {
    const window = new TokenWindow();
    window.add(1, 0);
    window.add(1, 10_000);
    expect(window.waitForSlotMs(3, 20_000)).toBe(0);

    window.add(1, 20_000);
    expect(window.waitForSlotMs(3, 25_000)).toBe(35_000);
    expect(window.waitForSlotMs(2, 25_000)).toBe(45_000);
    expect(window.waitForSlotMs(3, TOKEN_WINDOW_MS)).toBe(0);
  });

  it('melupakan giliran yang umurnya sudah satu menit', () => {
    const window = new TokenWindow();
    window.add(BUDGET, 0);

    expect(window.waitForRoomMs(1, BUDGET, TOKEN_WINDOW_MS - 1)).toBe(1);
    expect(window.waitForRoomMs(1, BUDGET, TOKEN_WINDOW_MS)).toBe(0);
    expect(window.waitUntilEmptyMs(TOKEN_WINDOW_MS)).toBe(0);
  });

  it('menunggu jendela kosong untuk giliran yang lebih besar dari anggarannya', () => {
    const window = new TokenWindow();
    window.add(10, 0);
    window.add(10, 5_000);

    expect(window.waitForRoomMs(BUDGET + 1, BUDGET, 6_000)).toBe(59_000);
    expect(window.waitUntilEmptyMs(6_000)).toBe(59_000);
    // An empty window is the best there will ever be, so it goes.
    expect(window.waitForRoomMs(BUDGET + 1, BUDGET, 65_000)).toBe(0);
  });

  it('memakai angka yang dikoreksi dan melepas permintaan yang ditolak', () => {
    const window = new TokenWindow();
    const spend = window.add(100_000, 0);
    spend.tokens = 150_000;
    expect(window.waitForRoomMs(60_000, BUDGET, 0)).toBe(TOKEN_WINDOW_MS);

    window.remove(spend);
    expect(window.waitForRoomMs(60_000, BUDGET, 0)).toBe(0);
  });
});
