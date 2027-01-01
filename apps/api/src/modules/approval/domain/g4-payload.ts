/**
 * The G4 snapshot two people sign: which invoices, how much, to which account
 * and on which day (T-43, PRD.md §6).
 *
 * Built from the database at the request and rebuilt from it at every decision
 * and at the schedule. `signed` is the stored payload on a rebuild.
 *
 * Pure module (ARCHITECTURE.md §3): no clock, no Prisma, no Nest.
 */

import {
  cleanUntrusted,
  formatRupiah,
  INVOICE_NUMBER_MAX_LENGTH,
  payableRupiahOf,
  type G4ApprovalPayload,
  type PaymentStatus,
} from '@dapurjaga/shared';

import { ApprovalError } from './errors.js';
import { judgeAccount, type SupplierAccount } from './supplier-account.js';

export interface G4Invoice {
  id: string;
  number: string;
  status: string;
  amountRupiah: bigint;
  /** `Invoice.matchResult`: what is left to pay, after a credit note (T-50). */
  matchResult?: unknown;
  /** `Invoice.lines` as stored, for what the supplier wrote on them (T-55). */
  lines?: unknown;
  poNumber: string;
  supplierCode: string;
  supplierName: string;
  account: SupplierAccount & { last4: string };
  payment: { status: PaymentStatus; failureReason: string | null; sentAt: Date | null } | null;
}

export interface G4PayloadInput {
  periodId: string;
  runId: string;
  scheduledFor: string;
  /** Invoice ids or numbers, as the agent named them. */
  targets: readonly string[];
  invoices: readonly G4Invoice[];
  signed?: G4ApprovalPayload | undefined;
}

export function buildG4Payload(input: G4PayloadInput): {
  payload: G4ApprovalPayload;
  summary: string;
} {
  const invoices = selectPayable(input);
  assertAccounts(invoices, input.signed);

  const total = invoices.reduce((sum, invoice) => sum + payableRupiahOf(invoice), 0n);
  return {
    payload: {
      gate: 'G4',
      periodId: input.periodId,
      runId: input.runId,
      scheduledFor: input.scheduledFor,
      invoiceCount: invoices.length,
      totalRupiah: total.toString(),
      invoices: invoices.map((invoice) => ({
        invoiceId: invoice.id,
        number: invoice.number,
        poNumber: invoice.poNumber,
        supplierCode: invoice.supplierCode,
        supplierName: invoice.supplierName,
        amountRupiah: payableRupiahOf(invoice).toString(),
        bankAccountHash: invoice.account.currentHash,
        bankAccountLast4: invoice.account.last4,
      })),
    },
    summary: `G4 · Bayar ${String(invoices.length)} tagihan, total ${formatRupiah(total)}`,
  };
}

/** Every named invoice, once, in a fixed order; refused unless all can be paid. */
function selectPayable(input: G4PayloadInput): G4Invoice[] {
  const { targets, invoices, signed } = input;
  if (targets.length === 0) {
    throw new ApprovalError(
      'APPROVAL_TARGET_EMPTY',
      'G4 butuh targetIds: sebutkan nomor tagihan yang akan dibayar.',
    );
  }
  const problems: string[] = [];
  const selected = new Map<string, G4Invoice>();
  for (const target of new Set(targets)) {
    const matches = invoices.filter(({ id, number }) => id === target || number === target);
    const [invoice] = matches;
    if (invoice === undefined || matches.length > 1) {
      problems.push(`${target} ${invoice === undefined ? 'tidak ditemukan' : 'tidak unik'}`);
    } else if (invoice.payment !== null) {
      problems.push(`${nameOf(invoice)} sudah punya pembayaran (${invoice.payment.status})`);
    } else if (invoice.status !== 'MATCHED') {
      problems.push(`${nameOf(invoice)} belum cocok (${invoice.status})`);
    } else {
      selected.set(invoice.id, invoice);
    }
  }
  if (problems.length > 0) {
    throw signed === undefined
      ? new ApprovalError(
          'APPROVAL_TARGET_EMPTY',
          `Tagihan tidak bisa dibayar: ${problems.join('; ')}.`,
        )
      : new ApprovalError(
          'APPROVAL_HASH_MISMATCH',
          `Tagihan berubah setelah diajukan: ${problems.join('; ')}. Minta persetujuan ulang.`,
        );
  }
  return [...selected.values()].sort((left, right) => (left.id < right.id ? -1 : 1));
}

function assertAccounts(
  invoices: readonly G4Invoice[],
  signed: G4ApprovalPayload | undefined,
): void {
  const signedHashes = new Map(
    signed?.invoices.map((invoice) => [invoice.invoiceId, invoice.bankAccountHash]),
  );
  const held = invoices.filter(
    (invoice) => judgeAccount(invoice.account, signedHashes.get(invoice.id)) !== 'MATCHES',
  );
  if (held.length === 0) {
    return;
  }
  const numbers = held.map(nameOf).join(', ');
  const suppliers = [...new Set(held.map((invoice) => invoice.supplierCode))].join(', ');
  throw new ApprovalError(
    'BANK_ACCOUNT_CHANGED',
    `Rekening ${suppliers} berubah atau belum bisa diverifikasi, jadi pembayaran ${numbers} ditahan. Verifikasi dilakukan di luar sistem.`,
    { invoiceNumbers: numbers, supplierCodes: suppliers },
  );
}

/** The supplier's own number, fit for a sentence. The payload keeps it as it is. */
function nameOf({ number }: G4Invoice): string {
  return cleanUntrusted(number, INVOICE_NUMBER_MAX_LENGTH);
}
