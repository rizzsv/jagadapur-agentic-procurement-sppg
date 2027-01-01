/**
 * The G5 snapshot the Kepala SPPG signs: the whole report of the period about
 * to be locked (T-51, PRD.md §6).
 *
 * Pure module (ARCHITECTURE.md §3): no clock, no Prisma, no Nest.
 */

import { formatRupiah, type G5ApprovalPayload, type PeriodReport } from '@dapurjaga/shared';

import { describeOpenItems, isPeriodOver } from '../../report/domain/period-report.js';

import { ApprovalError } from './errors.js';

/**
 * `asOf` is the run's day when asking, and null when rebuilding before the lock.
 * A rebuild judges nothing: work opened after the signature is a different
 * report, and its hash says so.
 */
export function buildG5Payload(input: { report: PeriodReport; asOf: Date | null }): {
  payload: G5ApprovalPayload;
  summary: string;
} {
  const { report, asOf } = input;
  if (asOf !== null) {
    assertClosable(report, asOf);
  }
  const summary = summarize(report);
  return {
    payload: {
      gate: 'G5',
      periodId: report.periodId,
      periodSequence: report.periodSequence,
      summary,
      report,
    },
    summary,
  };
}

function assertClosable(report: PeriodReport, asOf: Date): void {
  const period = `Periode ${String(report.periodSequence)}`;
  if (!isPeriodOver(report.endDate, asOf)) {
    throw new ApprovalError(
      'PERIOD_NOT_CLOSABLE',
      `${period} belum berakhir. Hari terakhirnya ${report.endDate}.`,
    );
  }
  if (report.openItems.length > 0) {
    throw new ApprovalError(
      'PERIOD_NOT_CLOSABLE',
      `${period} belum bisa dikunci, masih ada ${String(report.openItems.length)} pekerjaan: ${describeOpenItems(report.openItems)}.`,
    );
  }
}

function summarize(report: PeriodReport): string {
  const over =
    report.overspendRupiah === '0'
      ? ''
      : ` (melebihi pagu ${formatRupiah(report.overspendRupiah)})`;
  return (
    `G5 · Kunci laporan periode ${String(report.periodSequence)}: ` +
    `realisasi ${formatRupiah(report.realisasiRupiah)}${over}, ` +
    `sisa dana ${formatRupiah(report.carryOutRupiah)}, ` +
    `${String(report.exceptions.length)} pengecualian`
  );
}
