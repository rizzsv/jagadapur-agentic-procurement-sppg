import { describe, expect, it } from '@jest/globals';

import { judgeSmoke } from './smoke-verdict.js';

describe('putusan agent:smoke', () => {
  it('sukses hanya kalau run menunggu persetujuan yang benar-benar diminta', () => {
    expect(
      judgeSmoke({ status: 'WAITING_APPROVAL', gateOpened: true, stoppedReason: null }).exitCode,
    ).toBe(0);
    expect(
      judgeSmoke({ status: 'WAITING_APPROVAL', gateOpened: false, stoppedReason: null }).exitCode,
    ).toBe(1);
  });

  it('menganggap COMPLETED tanpa approval sebagai gagal', () => {
    // The run of 22 December: COMPLETED, no approval, no order, exit code 0.
    const verdict = judgeSmoke({ status: 'COMPLETED', gateOpened: false, stoppedReason: null });

    expect(verdict.exitCode).toBe(1);
    expect(verdict.message).toContain('tanpa meminta persetujuan G1');
  });

  it('mencetak alasan run yang dihentikan', () => {
    const verdict = judgeSmoke({
      status: 'STOPPED',
      gateOpened: false,
      stoppedReason: 'Aturan masih gagal setelah 2 putaran perbaikan.',
    });

    expect(verdict.exitCode).toBe(1);
    expect(verdict.message).toContain('Aturan masih gagal setelah 2 putaran perbaikan.');
  });
});
