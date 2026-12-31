import { describe, expect, it } from '@jest/globals';
import { InvoiceMatchResultSchema, payableRupiahOf } from '@dapurjaga/shared';

import { INITIAL_RULE_PARAMS as INITIAL } from '../../rules/domain/initial-rule-config.js';
import { evaluateR7 } from '../../rules/domain/compliance/r7-invoice-variance.js';
import { parseRuleParams } from '../../rules/domain/rule-params.js';

import {
  isSettled,
  matchInvoice,
  type MatchClaim,
  type ThreeWayMatchInput,
} from './three-way-match.js';

const INITIAL_RULE_PARAMS = parseRuleParams(INITIAL);

const CODES = new Map([
  ['ayam', 'AYAM-KARKAS'],
  ['wortel', 'WORTEL'],
  ['tomat', 'TOMAT'],
]);

const ordered = (ingredientId: string, quantity: string, price: string) => ({
  ingredientId,
  unit: 'KG' as const,
  quantity,
  unitPriceRupiah: price,
});
const received = (ingredientId: string, receivedQuantity: string) => ({
  ingredientId,
  unit: 'KG' as const,
  receivedQuantity,
});

/** Scenario 3: 100 kg ordered and billed at Rp40.000, 92 kg delivered. */
function chicken(change: Partial<ThreeWayMatchInput> = {}): ThreeWayMatchInput {
  return {
    invoice: { id: 'inv-ayam', purchaseOrderId: 'po-ayam', supplierId: 'sup-ayam' },
    amountRupiah: 4_000_000n,
    invoiceLines: [ordered('ayam', '100.000', '40000')],
    poNumber: 'PO-2026-12-0007',
    orderedLines: [ordered('ayam', '100.000', '40000')],
    receiptLines: [received('ayam', '92.000')],
    billedElsewhere: [],
    claims: [],
    usedClaimIds: [],
    ingredientCodes: CODES,
    params: INITIAL_RULE_PARAMS,
    ruleConfigVersion: 1,
    ...change,
  };
}

const claim = (change: Partial<MatchClaim> = {}): MatchClaim => ({
  id: 'klaim-1',
  kind: 'CREDIT_NOTE',
  status: 'SENT',
  amountRupiah: 320_000n,
  invoiceId: 'inv-ayam',
  lines: [{ ingredientCode: 'AYAM-KARKAS', unit: 'KG', shortQuantity: '8.000' }],
  ...change,
});

/** A bill for carrots, delivered in full, with one thing changed. */
function carrots(change: Partial<ThreeWayMatchInput> = {}): ThreeWayMatchInput {
  return chicken({
    amountRupiah: 700_000n,
    invoiceLines: [ordered('wortel', '50.000', '14000')],
    orderedLines: [ordered('wortel', '50.000', '14000')],
    receiptLines: [received('wortel', '50.000')],
    ...change,
  });
}

describe('status tiap baris', () => {
  it('OK kalau dipesan, diterima, dan ditagih sama', () => {
    const result = matchInvoice(carrots());

    expect(result).toEqual({
      version: 1,
      verdict: 'MATCHED',
      lines: [
        {
          ingredientCode: 'WORTEL',
          unit: 'KG',
          orderedQuantity: '50.000',
          receivedQuantity: '50.000',
          invoicedQuantity: '50.000',
          poUnitPriceRupiah: '14000',
          invoiceUnitPriceRupiah: '14000',
          status: 'OK',
        },
      ],
      invoiceAmountRupiah: '700000',
      supportedValueRupiah: '700000',
      differenceRupiah: '0',
      toleranceBasisPoints: '200',
      ruleConfigVersion: 1,
      claimId: null,
      creditRupiah: '0',
      payableRupiah: '700000',
      reasons: [],
    });
    expect(InvoiceMatchResultSchema.parse(result)).toEqual(result);
  });

  it('meloloskan harga di bawah harga PO', () => {
    const result = matchInvoice(
      carrots({ amountRupiah: 650_000n, invoiceLines: [ordered('wortel', '50.000', '13000')] }),
    );

    expect(result).toMatchObject({ verdict: 'MATCHED', payableRupiah: '650000' });
    expect(result.differenceRupiah).toBe('-50000');
  });

  it('PRICE_ABOVE_PO menjadi DISPUTED walau selisihnya di dalam toleransi', () => {
    const result = matchInvoice(
      carrots({ amountRupiah: 700_050n, invoiceLines: [ordered('wortel', '50.000', '14001')] }),
    );

    expect(result).toMatchObject({
      verdict: 'DISPUTED',
      payableRupiah: '0',
      lines: [{ status: 'PRICE_ABOVE_PO' }],
    });
    expect(result.reasons.join(' ')).toContain('WORTEL');
  });

  it('NOT_ORDERED untuk barang yang tidak ada di PO, dan untuk satuan lain', () => {
    const extra = matchInvoice(
      carrots({
        amountRupiah: 800_000n,
        invoiceLines: [ordered('wortel', '50.000', '14000'), ordered('tomat', '10.000', '10000')],
      }),
    );
    expect(extra.verdict).toBe('DISPUTED');
    expect(extra.lines).toMatchObject([
      { status: 'OK' },
      { ingredientCode: 'TOMAT', status: 'NOT_ORDERED', poUnitPriceRupiah: null },
    ]);

    const otherUnit = matchInvoice(
      carrots({ invoiceLines: [{ ...ordered('wortel', '50.000', '14000'), unit: 'PCS' }] }),
    );
    expect(otherUnit.lines[0]?.status).toBe('NOT_ORDERED');
  });

  it('QTY_ABOVE_RECEIVED kalau dua baris tagihan untuk bahan yang sama melebihi penerimaan', () => {
    const result = matchInvoice(
      carrots({
        amountRupiah: 840_000n,
        invoiceLines: [ordered('wortel', '30.000', '14000'), ordered('wortel', '30.000', '14000')],
      }),
    );

    expect(result.lines).toMatchObject([
      { invoicedQuantity: '60.000', status: 'QTY_ABOVE_RECEIVED' },
    ]);
  });

  it('memakai harga PO terendah kalau PO punya dua harga', () => {
    const twoPrices = {
      orderedLines: [ordered('wortel', '25.000', '14000'), ordered('wortel', '25.000', '13000')],
    };
    const high = matchInvoice(carrots(twoPrices));
    expect(high.lines[0]).toMatchObject({ poUnitPriceRupiah: '13000', status: 'PRICE_ABOVE_PO' });
    expect(high.supportedValueRupiah).toBe('650000');

    const low = matchInvoice(
      carrots({
        ...twoPrices,
        amountRupiah: 650_000n,
        invoiceLines: [ordered('wortel', '50.000', '13000')],
      }),
    );
    expect(low.verdict).toBe('MATCHED');
  });

  it('menjumlahkan dua penerimaan untuk satu PO', () => {
    const result = matchInvoice(
      carrots({ receiptLines: [received('wortel', '30.000'), received('wortel', '20.000')] }),
    );

    expect(result).toMatchObject({ verdict: 'MATCHED', supportedValueRupiah: '700000' });
    expect(result.lines[0]?.receivedQuantity).toBe('50.000');
  });
});

describe('toleransi dan angka R7', () => {
  it('MATCHED dengan R7 WARN, dengan alasan yang menyebut selisihnya', () => {
    // Every line agrees; the total is 1% above them, inside the 2% tolerance.
    const result = matchInvoice(carrots({ amountRupiah: 707_000n }));

    expect(result).toMatchObject({
      verdict: 'MATCHED',
      differenceRupiah: '7000',
      payableRupiah: '707000',
    });
    expect(result.reasons).toHaveLength(1);
    expect(result.reasons[0]).toContain('Rp7.000');
  });

  it('DISPUTED kalau total di atas toleransi walau semua baris OK', () => {
    expect(matchInvoice(carrots({ amountRupiah: 720_000n })).verdict).toBe('DISPUTED');
  });

  it.each([chicken(), carrots(), carrots({ amountRupiah: 707_000n })])(
    'memakai angka yang sama persis dengan fakta R7',
    (input) => {
      const result = matchInvoice(input);
      const [r7] = evaluateR7(
        [
          {
            invoiceId: input.invoice.id,
            poDraftId: input.invoice.purchaseOrderId,
            supplierId: input.invoice.supplierId,
            amountRupiah: input.amountRupiah,
            receivedValueRupiah: BigInt(result.supportedValueRupiah),
          },
        ],
        INITIAL_RULE_PARAMS,
      );

      expect(r7?.facts).toMatchObject({
        invoiceAmountRupiah: result.invoiceAmountRupiah,
        receivedValueRupiah: result.supportedValueRupiah,
        differenceRupiah: result.differenceRupiah,
        toleranceBasisPoints: result.toleranceBasisPoints,
      });
    },
  );
});

describe('ayam kurang 8 kg dan klaim G3', () => {
  it('DISPUTED tanpa klaim, dengan saran mengajukan klaim', () => {
    // A failed claim never gets here: `findActiveClaimForReceipt` leaves it out.
    const result = matchInvoice(chicken());

    expect(result).toMatchObject({
      verdict: 'DISPUTED',
      differenceRupiah: '320000',
      claimId: null,
      creditRupiah: '0',
      payableRupiah: '0',
      lines: [{ receivedQuantity: '92.000', status: 'QTY_ABOVE_RECEIVED' }],
    });
    expect(result.reasons.join(' ')).toContain('klaim G3 untuk PO-2026-12-0007');
  });

  it('WAITING selama klaim masih QUEUED', () => {
    const result = matchInvoice(chicken({ claims: [claim({ status: 'QUEUED' })] }));

    expect(result).toMatchObject({ verdict: 'WAITING', payableRupiah: '0', claimId: null });
    expect(result.reasons.join(' ')).toContain(
      'klaim G3 belum diterima portal, cocokkan lagi nanti',
    );
  });

  it('MATCHED sesudah nota kredit SENT, membayar sisanya', () => {
    const result = matchInvoice(chicken({ claims: [claim()] }));

    expect(result).toMatchObject({
      verdict: 'MATCHED',
      claimId: 'klaim-1',
      creditRupiah: '320000',
      payableRupiah: '3680000',
    });
    expect(payableRupiahOf({ amountRupiah: 4_000_000n, matchResult: result })).toBe(3_680_000n);
  });

  it.each([
    ['klaim FAILED', claim({ status: 'FAILED' })],
    ['klaim retur', claim({ kind: 'RETURN' })],
    ['potongan yang kurang', claim({ amountRupiah: 100_000n })],
    ['potongan untuk tagihan lain', claim({ invoiceId: 'inv-lain' })],
    [
      'potongan untuk barang lain',
      claim({ lines: [{ ingredientCode: 'WORTEL', unit: 'KG', shortQuantity: '8.000' }] }),
    ],
    [
      'potongan untuk jumlah yang lebih kecil',
      claim({ lines: [{ ingredientCode: 'AYAM-KARKAS', unit: 'KG', shortQuantity: '4.000' }] }),
    ],
    ['potongan sebesar tagihan', claim({ amountRupiah: 4_000_000n })],
  ])('DISPUTED dengan %s', (_name, wrong) => {
    expect(matchInvoice(chicken({ claims: [wrong] }))).toMatchObject({
      verdict: 'DISPUTED',
      claimId: null,
      creditRupiah: '0',
      payableRupiah: '0',
    });
  });

  it('klaim tidak menutup harga di atas PO', () => {
    const result = matchInvoice(
      chicken({
        amountRupiah: 4_100_000n,
        invoiceLines: [ordered('ayam', '100.000', '41000')],
        claims: [claim({ amountRupiah: 1_000_000n })],
      }),
    );

    expect(result.verdict).toBe('DISPUTED');
  });
});

describe('dua tagihan untuk satu PO', () => {
  it('tidak membayar barang yang sudah ditagih, walau klaimnya terkirim', () => {
    const billedElsewhere = [ordered('ayam', '100.000', '40000')];
    const result = matchInvoice(chicken({ billedElsewhere, claims: [claim()] }));

    expect(result.verdict).toBe('DISPUTED');
    expect(result.reasons.join(' ')).toContain('tagihan lain');
  });

  it('tidak memakai satu nota kredit untuk dua tagihan', () => {
    const input = chicken({ claims: [claim({ invoiceId: null })] });

    expect(matchInvoice(input).verdict).toBe('MATCHED');
    expect(matchInvoice({ ...input, usedClaimIds: ['klaim-1'] })).toMatchObject({
      verdict: 'DISPUTED',
      claimId: null,
    });
  });

  it('nilai barang lain di PO tidak menutup kelebihan tagihan ini', () => {
    // The order's carrots, billed elsewhere, are worth more than the shortage.
    const claims = [
      claim({
        invoiceId: null,
        lines: [{ ingredientCode: 'WORTEL', unit: 'KG', shortQuantity: '20.000' }],
      }),
    ];
    const result = matchInvoice(
      chicken({
        orderedLines: [ordered('ayam', '100.000', '40000'), ordered('wortel', '100.000', '14000')],
        receiptLines: [received('ayam', '92.000'), received('wortel', '80.000')],
        billedElsewhere: [ordered('wortel', '80.000', '14000')],
        claims,
      }),
    );

    expect(result).toMatchObject({ verdict: 'DISPUTED', claimId: null, payableRupiah: '0' });
  });

  it('menerima dua tagihan yang masing-masing menagih sebagian', () => {
    const half = [ordered('wortel', '25.000', '14000')];
    expect(
      matchInvoice(carrots({ amountRupiah: 350_000n, invoiceLines: half, billedElsewhere: half }))
        .verdict,
    ).toBe('MATCHED');
  });
});

it('hanya RECEIVED dan DISPUTED yang boleh dicocokkan lagi', () => {
  expect(['RECEIVED', 'DISPUTED', 'MATCHED', 'PAID'].map((status) => isSettled(status))).toEqual([
    false,
    false,
    true,
    true,
  ]);
});
