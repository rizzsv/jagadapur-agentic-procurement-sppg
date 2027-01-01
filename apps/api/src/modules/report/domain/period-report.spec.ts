import { createHash } from 'node:crypto';

import { describe, expect, it } from '@jest/globals';
import { canonicalJson, PeriodReportSchema } from '@dapurjaga/shared';

import { buildPeriodDashboard } from '../../dashboard/domain/period-dashboard.js';

import {
  buildPeriodReport,
  describeOpenItems,
  isPeriodOver,
  type PeriodReportInput,
  type ReportInvoice,
  type ReportOrder,
} from './period-report.js';

const SUPPLIER = { supplierCode: 'SUP-1', supplierName: 'Satu' };
const BUDGET = { kelompokA: 8_000n, kelompokB: 10_000n };
const SPLIT = [
  { groupCode: 'kelompokA', portions: 1_200 },
  { groupCode: 'kelompokB', portions: 1_800 },
];

const order = (change: Partial<ReportOrder> = {}): ReportOrder => ({
  id: 'po-1',
  number: 'PO-1',
  status: 'MATCHED',
  totalRupiah: 1_000_000n,
  receiptCount: 1,
  ...change,
});

const invoice = (change: Partial<ReportInvoice> = {}): ReportInvoice => ({
  id: 'inv-1',
  number: 'INV-1',
  poNumber: 'PO-1',
  ...SUPPLIER,
  status: 'PAID',
  amountRupiah: 1_000_000n,
  matchResult: null,
  payment: { id: 'pay-1', status: 'SENT', amountRupiah: 900_000n, failureReason: null },
  ...change,
});

const input = (change: Partial<PeriodReportInput> = {}): PeriodReportInput => ({
  period: {
    id: 'period-3',
    sequence: 3,
    startDate: '2026-12-14',
    endDate: '2026-12-25',
    carryInRupiah: 500_000n,
  },
  ruleConfigVersion: 1,
  budgetPerPortionRupiah: BUDGET,
  maxPortionsPerDay: 3_000,
  menuDays: [
    { serviceDate: '2026-12-14', portions: 3_000, portionGroups: SPLIT },
    { serviceDate: '2026-12-15', portions: 3_000, portionGroups: SPLIT },
  ],
  orders: [order()],
  invoices: [invoice()],
  claims: [],
  receipts: [],
  waivers: [],
  pendingMessages: [],
  runs: [],
  ...change,
});

const claim = {
  id: 'claim-1',
  poNumber: 'PO-1',
  ...SUPPLIER,
  kind: 'CREDIT_NOTE' as const,
  status: 'SENT' as const,
  amountRupiah: 320_000n,
  failureReason: null,
};

const waiver = {
  id: 'apr-2',
  runId: 'run-1',
  status: 'CONSUMED' as const,
  decisions: [
    { name: 'Kepala', role: 'KEPALA_SPPG' as const, decision: 'APPROVE' as const, reason: null },
  ],
  payload: null,
};

describe('angka laporan', () => {
  it('memakai pagu yang sama persis dengan dashboard, ditambah sisa periode lalu', () => {
    const facts = input({
      menuDays: [
        { serviceDate: '2026-12-14', portions: 3_000, portionGroups: SPLIT },
        // No split: the dashboard leaves this day out, and so must the report.
        { serviceDate: '2026-12-15', portions: 3_000, portionGroups: null },
      ],
    });
    const { budget } = buildPeriodDashboard({
      period: { ...facts.period, status: 'ACTIVE' },
      menuDays: facts.menuDays,
      purchaseOrders: [],
      budgetPerPortionRupiah: BUDGET,
      maxPortionsPerDay: 3_000,
      lastRun: null,
      asOf: new Date('2026-12-26T00:00:00.000Z'),
    });

    const report = buildPeriodReport(facts);

    expect(budget.budgetTotalRupiah).toBe('27600000');
    expect(report.budgetRupiah).toBe(budget.budgetTotalRupiah);
    expect(report.paguRupiah).toBe('28100000');
  });

  it('menghitung realisasi hanya dari pembayaran SENT, bukan dari status PO', () => {
    const payment = (status: 'SCHEDULED' | 'FAILED' | 'CANCELLED', id: string) =>
      invoice({
        id,
        number: id,
        status: 'MATCHED',
        payment: { id: `pay-${id}`, status, amountRupiah: 5_000_000n, failureReason: null },
      });

    const report = buildPeriodReport(
      input({
        orders: [order({ status: 'PAID', totalRupiah: 7_000_000n })],
        invoices: [
          invoice(),
          payment('SCHEDULED', 'a'),
          payment('FAILED', 'b'),
          payment('CANCELLED', 'c'),
        ],
      }),
    );

    expect(report).toMatchObject({
      committedRupiah: '7000000',
      invoicedRupiah: '4000000',
      realisasiRupiah: '900000',
      carryOutRupiah: '54800000',
      overspendRupiah: '0',
    });
  });

  it('menghitung komitmen dari PO yang sudah sampai ke pemasok saja', () => {
    const statuses = [
      'DRAFT',
      'PENDING_APPROVAL',
      'APPROVED',
      'CANCELLED',
      'SENT',
      'PARTIALLY_RECEIVED',
      'RECEIVED',
      'CLOSED_SHORT',
      'INVOICED',
      'MATCHED',
      'PAID',
    ] as const;

    const report = buildPeriodReport(
      input({
        orders: statuses.map((status) => order({ id: status, number: status, status })),
      }),
    );

    expect(report.committedRupiah).toBe('7000000');
  });

  it('menjumlahkan klaim yang sudah diterima portal saja', () => {
    const report = buildPeriodReport(
      input({
        claims: [
          claim,
          { ...claim, id: 'claim-2', status: 'FAILED' },
          { ...claim, id: 'claim-3', status: 'QUEUED' },
        ],
      }),
    );

    expect(report.claimedRupiah).toBe('320000');
    expect(report.exceptions.filter(({ kind }) => kind === 'G3_CLAIM')).toHaveLength(3);
  });

  it('melaporkan belanja melebihi pagu sebagai temuan, dengan sisa nol', () => {
    const report = buildPeriodReport(
      input({
        invoices: [
          invoice({
            payment: {
              id: 'pay-1',
              status: 'SENT',
              amountRupiah: 55_700_001n,
              failureReason: null,
            },
          }),
        ],
      }),
    );

    expect(report).toMatchObject({ carryOutRupiah: '0', overspendRupiah: '1' });
    expect(report.exceptions).toEqual([{ kind: 'OVERSPEND', overspendRupiah: '1' }]);
    expect(report.openItems).toEqual([]);
  });
});

describe('pekerjaan yang menghalangi kunci', () => {
  const unpaid = { status: 'MATCHED' as const, payment: null };
  const scheduled = {
    id: 'pay-1',
    status: 'SCHEDULED' as const,
    amountRupiah: 1n,
    failureReason: null,
  };

  it.each<[string, Partial<PeriodReportInput>, string, string]>([
    [
      'tagihan belum dicocokkan',
      { invoices: [invoice({ status: 'RECEIVED', payment: null })] },
      'INVOICE_NOT_MATCHED',
      'INV-1',
    ],
    ['tagihan belum dibayar', { invoices: [invoice(unpaid)] }, 'INVOICE_NOT_PAID', 'INV-1'],
    [
      'pembayaran gagal',
      {
        invoices: [invoice({ status: 'MATCHED', payment: { ...scheduled, status: 'FAILED' } })],
      },
      'INVOICE_NOT_PAID',
      'INV-1',
    ],
    [
      'pembayaran di antrean',
      { invoices: [invoice({ status: 'MATCHED', payment: scheduled })] },
      'PAYMENT_NOT_SENT',
      'INV-1',
    ],
    ['klaim di antrean', { claims: [{ ...claim, status: 'QUEUED' }] }, 'CLAIM_NOT_SENT', 'PO-1'],
    [
      'pesan belum terkirim',
      { pendingMessages: [{ id: 'msg-1', subjectId: 'po-1', reference: 'PO-1' }] },
      'OUTBOX_NOT_SENT',
      'PO-1',
    ],
    [
      'PO tanpa penerimaan',
      { orders: [order({ status: 'SENT', receiptCount: 0 })] },
      'ORDER_NOT_RECEIVED',
      'PO-1',
    ],
  ])('mendeteksi %s', (_name, change, code, reference) => {
    expect(buildPeriodReport(input(change)).openItems).toMatchObject([{ code, reference }]);
  });

  it('tidak menyebut pembayaran atau klaim yang sama dua kali lewat pesannya', () => {
    const report = buildPeriodReport(
      input({
        invoices: [invoice({ status: 'MATCHED', payment: scheduled })],
        claims: [{ ...claim, status: 'QUEUED' }],
        pendingMessages: [
          { id: 'msg-1', subjectId: 'pay-1', reference: 'INV-1' },
          { id: 'msg-2', subjectId: 'claim-1', reference: 'PO-1' },
        ],
      }),
    );

    expect(report.openItems.map(({ code }) => code)).toEqual([
      'CLAIM_NOT_SENT',
      'PAYMENT_NOT_SENT',
    ]);
  });

  it('mencatat sengketa sebagai pengecualian tanpa menghalangi', () => {
    const report = buildPeriodReport(
      input({
        invoices: [
          invoice({
            status: 'DISPUTED',
            payment: null,
            matchResult: {
              version: 1,
              verdict: 'DISPUTED',
              lines: [],
              invoiceAmountRupiah: '1000000',
              supportedValueRupiah: '900000',
              differenceRupiah: '100000',
              toleranceBasisPoints: '0',
              ruleConfigVersion: 1,
              claimId: null,
              creditRupiah: '0',
              payableRupiah: '0',
              reasons: ['harga di atas PO'],
            },
          }),
        ],
      }),
    );

    expect(report.openItems).toEqual([]);
    expect(report.exceptions).toMatchObject([
      {
        kind: 'INVOICE_DISPUTED',
        number: 'INV-1',
        reasons: ['harga di atas PO'],
        label: 'sengketa belum selesai saat kunci',
      },
    ]);
  });

  it('menyebut tiap pekerjaan, dan memotong daftar yang panjang', () => {
    const items = Array.from({ length: 12 }, (_unused, index) => ({
      code: 'INVOICE_NOT_PAID' as const,
      reference: `INV-${String(index)}`,
      detail: 'belum dibayar',
    }));

    expect(describeOpenItems(items.slice(0, 2))).toBe('INV-0: belum dibayar; INV-1: belum dibayar');
    expect(describeOpenItems(items)).toContain('dan 2 lainnya');
  });
});

describe('pengecualian', () => {
  it('memuat G2, pembayaran gagal, dan penerimaan yang tidak lengkap', () => {
    const report = buildPeriodReport(
      input({
        waivers: [waiver],
        invoices: [
          invoice({
            status: 'MATCHED',
            payment: {
              id: 'pay-1',
              status: 'FAILED',
              amountRupiah: 1_000_000n,
              failureReason: 'Ditolak bank',
            },
          }),
        ],
        receipts: [
          {
            id: 'gr-1',
            poNumber: 'PO-1',
            ...SUPPLIER,
            status: 'SHORT',
            notes: 'kurang 8 kg',
            lines: [
              {
                ingredientCode: 'AYAM',
                unit: 'KG',
                orderedQuantity: '100',
                receivedQuantity: '92',
                note: null,
              },
            ],
          },
          { id: 'gr-2', poNumber: 'PO-1', ...SUPPLIER, status: 'COMPLETE', notes: null, lines: [] },
        ],
      }),
    );

    expect(report.exceptions.map(({ kind }) => kind)).toEqual([
      'G2_WAIVER',
      'PAYMENT_FAILED',
      'RECEIPT_SHORT',
    ]);
    expect(report.exceptions[0]).toMatchObject({
      status: 'CONSUMED',
      decisions: [{ name: 'Kepala' }],
    });
    expect(() => PeriodReportSchema.parse(report)).not.toThrow();
  });
});

describe('reportHash', () => {
  const full = input({
    orders: [order(), order({ id: 'po-2', number: 'PO-2', status: 'SENT', receiptCount: 0 })],
    invoices: [invoice(), invoice({ id: 'inv-2', number: 'INV-2', status: 'DISPUTED' })],
    claims: [claim, { ...claim, id: 'claim-2' }],
    waivers: [waiver, { ...waiver, id: 'apr-3' }],
    runs: [
      { id: 'run-1', goal: 'satu', status: 'COMPLETED' },
      { id: 'run-2', goal: 'dua', status: 'STOPPED' },
    ],
  });

  it('sama untuk urutan baris yang berbeda', () => {
    const shuffled: PeriodReportInput = {
      ...full,
      menuDays: full.menuDays.toReversed(),
      orders: full.orders.toReversed(),
      invoices: full.invoices.toReversed(),
      claims: full.claims.toReversed(),
      waivers: full.waivers.toReversed(),
      runs: full.runs.toReversed(),
    };

    expect(buildPeriodReport(shuffled)).toEqual(buildPeriodReport(full));
  });

  it('memakai hash kanonik yang sama dengan payload persetujuan', () => {
    const { reportHash, ...content } = buildPeriodReport(full);

    // What `hashPayload` does to an approval's payload.
    expect(reportHash).toBe(createHash('sha256').update(canonicalJson(content)).digest('hex'));
  });

  it('berubah kalau satu rupiah berubah', () => {
    const changed = { ...full, claims: [{ ...claim, amountRupiah: 320_001n }, full.claims[1]!] };

    expect(buildPeriodReport(changed).reportHash).not.toBe(buildPeriodReport(full).reportHash);
  });
});

describe('isPeriodOver', () => {
  it('baru benar sesudah hari terakhirnya lewat di WIB', () => {
    expect(isPeriodOver('2026-12-25', new Date('2026-12-25T16:59:59.000Z'))).toBe(false);
    expect(isPeriodOver('2026-12-25', new Date('2026-12-25T17:00:00.000Z'))).toBe(true);
  });
});
