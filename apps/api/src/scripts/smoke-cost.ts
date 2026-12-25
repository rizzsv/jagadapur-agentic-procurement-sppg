import type { AgentStepDetail } from '@dapurjaga/shared';

/**
 * What a smoke run cost, in the three figures that decided whether the live run
 * of 25 December survived (KAN-43 decision 9): tokens in per turn, time spent
 * waiting for the per-minute quota (before a turn, or after a 429), and how long
 * the rules took to check.
 */
export function describeCost(steps: readonly AgentStepDetail[]): string[] {
  const turns = steps.flatMap(({ sequence, promptTokens }) =>
    promptTokens === null ? [] : [{ sequence, promptTokens }],
  );
  const waitedMs = steps.reduce((sum, step) => sum + (step.quotaWaitMs ?? 0), 0);
  const checks = steps.filter((step) => step.toolName === 'check_compliance');

  return [
    turns.length === 0
      ? 'Token masuk per giliran: tidak ada, model tidak dipanggil.'
      : `Token masuk per giliran: ${turns
          .map((turn) => `#${String(turn.sequence)} ${count(turn.promptTokens)}`)
          .join(', ')}; terbesar ${count(Math.max(...turns.map((turn) => turn.promptTokens)))}.`,
    `Total tunggu kuota (anggaran token dan 429): ${seconds(waitedMs)}.`,
    checks.length === 0
      ? 'check_compliance: tidak pernah dijalankan.'
      : `check_compliance: ${checks
          .map((step) => `#${String(step.sequence)} ${seconds(step.durationMs ?? 0)}`)
          .join(', ')}.`,
  ];
}

function count(value: number): string {
  return value.toLocaleString('id-ID');
}

function seconds(ms: number): string {
  const formatted = (ms / 1_000).toLocaleString('id-ID', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  return `${formatted} detik`;
}
