import { describe, expect, it } from '@jest/globals';

import {
  canTransition,
  isTerminalRunStatus,
  RunTransitionError,
  TERMINAL_RUN_STATUSES,
  transition,
} from './run-state.js';

/**
 * The state machine from ARCHITECTURE.md §4.
 *
 * Worth its own tests because every ending of a run goes through it, and the
 * expensive failure is the silent one: a run that was already `FAILED` being
 * moved to `COMPLETED` by a late callback would tell a Pengawas Keuangan the
 * shopping is ready when the agent gave up.
 */
describe('transisi status AgentRun', () => {
  it('mengizinkan jalur normal run yang sukses', () => {
    expect(transition('PLANNING', 'RUNNING')).toBe('RUNNING');
    expect(transition('RUNNING', 'COMPLETED')).toBe('COMPLETED');
  });

  it('mengizinkan jalur gerbang persetujuan sampai lanjut lagi', () => {
    expect(transition('RUNNING', 'WAITING_APPROVAL')).toBe('WAITING_APPROVAL');
    expect(transition('WAITING_APPROVAL', 'RESUMABLE')).toBe('RESUMABLE');
    expect(transition('RESUMABLE', 'RUNNING')).toBe('RUNNING');
  });

  it('mengizinkan persetujuan kedaluwarsa', () => {
    expect(transition('WAITING_APPROVAL', 'EXPIRED')).toBe('EXPIRED');
  });

  it.each([
    ['PLANNING', 'COMPLETED'],
    ['PLANNING', 'WAITING_APPROVAL'],
    ['RUNNING', 'RESUMABLE'],
    ['WAITING_APPROVAL', 'COMPLETED'],
    ['COMPLETED', 'RUNNING'],
    ['FAILED', 'COMPLETED'],
    ['STOPPED', 'RUNNING'],
    ['EXPIRED', 'RUNNING'],
  ] as const)('menolak %s → %s', (from, to) => {
    expect(canTransition(from, to)).toBe(false);
    expect(() => transition(from, to)).toThrow(RunTransitionError);
  });

  it('menyebut status asal dan tujuan di pesan errornya', () => {
    // The message is read in a log by somebody debugging a stuck run; a generic
    // "transisi tidak sah" would send them back to the code to find out which.
    expect(() => transition('COMPLETED', 'RUNNING')).toThrow(/COMPLETED.*RUNNING/u);
  });

  it('tidak mengizinkan transisi apa pun dari status terminal', () => {
    for (const status of TERMINAL_RUN_STATUSES) {
      expect(isTerminalRunStatus(status)).toBe(true);
      expect(canTransition(status, 'RUNNING')).toBe(false);
      expect(canTransition(status, 'FAILED')).toBe(false);
    }
  });

  it('menganggap status kerja bukan terminal', () => {
    expect(isTerminalRunStatus('PLANNING')).toBe(false);
    expect(isTerminalRunStatus('RUNNING')).toBe(false);
    expect(isTerminalRunStatus('WAITING_APPROVAL')).toBe(false);
    expect(isTerminalRunStatus('RESUMABLE')).toBe(false);
  });

  it('selalu bisa gagal atau dihentikan dari status kerja', () => {
    expect(canTransition('PLANNING', 'FAILED')).toBe(true);
    expect(canTransition('PLANNING', 'STOPPED')).toBe(true);
    expect(canTransition('RUNNING', 'FAILED')).toBe(true);
    expect(canTransition('RUNNING', 'STOPPED')).toBe(true);
    expect(canTransition('RESUMABLE', 'FAILED')).toBe(true);
  });
});
