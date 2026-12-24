import type { AgentRunStatus } from '@dapurjaga/shared';

/**
 * Whether a live smoke run did what it is for (KAN-28 decision 8).
 *
 * On its own, away from the script, so it can be tested without a model: the
 * script once reported a run that never asked for G1 as a success, and nothing
 * could have caught that but a person reading the log.
 */
export function judgeSmoke(run: {
  status: AgentRunStatus;
  /** Whether `approval.requested` was seen on the stream. */
  gateOpened: boolean;
  stoppedReason: string | null;
}): { exitCode: 0 | 1; message: string } {
  if (run.status === 'WAITING_APPROVAL' && run.gateOpened) {
    return { exitCode: 0, message: 'SUKSES: run berhenti di gerbang G1 dan menunggu persetujuan.' };
  }
  if (run.status === 'COMPLETED') {
    return {
      exitCode: 1,
      message: 'GAGAL: run berakhir COMPLETED tanpa meminta persetujuan G1.',
    };
  }
  if (run.status === 'STOPPED') {
    return {
      exitCode: 1,
      message: `GAGAL: run dihentikan. Alasan: ${run.stoppedReason ?? 'tidak tercatat'}`,
    };
  }
  return { exitCode: 1, message: `GAGAL: run berakhir dengan status ${run.status}.` };
}
