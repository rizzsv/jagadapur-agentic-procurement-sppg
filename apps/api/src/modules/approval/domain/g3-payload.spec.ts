import { describe, expect, it } from '@jest/globals';
import { canonicalJson, G3ApprovalPayloadSchema } from '@dapurjaga/shared';

import { isApprovalError } from './errors.js';
import { buildG3Payload, type G3PayloadInput, type G3Receipt } from './g3-payload.js';

const PO = 'PO-2026-12-0007';

const received = (
  receivedQuantity: string,
  overrides: Partial<G3Receipt['lines'][number]> = {},
) => ({
  ingredientId: 'ing-ayam',
  orderedQuantity: '100.000',
  receivedQuantity,
  unit: 'KG' as const,
  note: 'Kurang, sisa menyusul.',
  ...overrides,
});

const ordered = (overrides: Partial<G3Receipt['orderLines'][number]> = {}) => ({
  ingredientId: 'ing-ayam',
  unit: 'KG' as const,
  unitPriceRupiah: '40000',
  ...overrides,
});

const receipt = (overrides: Partial<G3Receipt> = {}): G3Receipt => ({
  id: 'gr-1',
  status: 'SHORT',
  receivedAt: new Date('2026-12-18T01:30:00.000Z'),
  poNumber: PO,
  supplierCode: 'SUP-PROTEIN-11',
  supplierName: 'Pemasok protein',
  invoiceNumber: 'INV-SUP-PROTEIN-11-0007',
  lines: [received('92.000')],
  orderLines: [ordered()],
  activeClaimStatus: null,
  ...overrides,
});

const input = (
  receipts: G3Receipt[] = [receipt()],
  overrides: Partial<G3PayloadInput> = {},
): G3PayloadInput => ({
  targets: [PO],
  receipts,
  ingredients: {
    'ing-ayam': { code: 'AYAM-KARKAS', name: 'Daging ayam ras karkas' },
    'ing-telur': { code: 'TELUR-AYAM', name: 'Telur ayam ras' },
  },
  toleranceBasisPoints: 200n,
  ruleConfigVersion: 1,
  isRebuild: false,
  ...overrides,
});

function codeOf(request: G3PayloadInput): string | null {
  try {
    buildG3Payload(request);
    return null;
  } catch (error) {
    return isApprovalError(error) ? error.code : 'BUKAN_APPROVAL_ERROR';
  }
}

describe('muatan G3', () => {
  it('mengklaim 8 dari 100 kg dengan harga di baris PO', () => {
    const { payload, summary } = buildG3Payload(input());

    expect(payload).toEqual({
      gate: 'G3',
      poNumber: PO,
      goodsReceiptId: 'gr-1',
      receivedAt: '2026-12-18T01:30:00.000Z',
      supplierCode: 'SUP-PROTEIN-11',
      supplierName: 'Pemasok protein',
      invoiceNumber: 'INV-SUP-PROTEIN-11-0007',
      kind: 'CREDIT_NOTE',
      lines: [
        {
          ingredientCode: 'AYAM-KARKAS',
          unit: 'KG',
          orderedQuantity: '100.000',
          receivedQuantity: '92.000',
          shortQuantity: '8.000',
          unitPriceRupiah: '40000',
          claimRupiah: '320000',
          kind: 'CREDIT_NOTE',
          reason: 'KURANG',
          note: 'Kurang, sisa menyusul.',
        },
      ],
      totalClaimRupiah: '320000',
      toleranceBasisPoints: 200,
      ruleConfigVersion: 1,
    });
    expect(G3ApprovalPayloadSchema.parse(payload)).toEqual(payload);
    expect(summary).toBe(
      'G3 · Potong tagihan SUP-PROTEIN-11 Rp320.000, daging ayam ras karkas kurang 8 kg',
    );
  });

  it('tidak mengklaim selisih yang persis di batas toleransi', () => {
    expect(codeOf(input([receipt({ lines: [received('98.000')] })]))).toBe('APPROVAL_TARGET_EMPTY');
  });

  it('mengklaim seluruh selisih begitu lewat satu gram', () => {
    const { payload } = buildG3Payload(input([receipt({ lines: [received('97.999')] })]));
    expect(payload.lines[0]).toMatchObject({ shortQuantity: '2.001', claimRupiah: '80040' });
  });

  it.each([
    ['DAMAGED', 'RUSAK'],
    ['REJECTED', 'DITOLAK'],
  ] as const)('menjadikan penerimaan %s sebagai retur', (status, reason) => {
    const { payload, summary } = buildG3Payload(input([receipt({ status })]));

    expect(payload).toMatchObject({ kind: 'RETURN', lines: [{ kind: 'RETURN', reason }] });
    expect(summary).toContain('G3 · Retur ke SUP-PROTEIN-11');
  });

  it('memakai RETURN untuk penerimaan campuran dan menyebut kind tiap baris', () => {
    const { payload } = buildG3Payload(
      input([
        receipt({
          status: 'DAMAGED',
          lines: [
            received('92.000'),
            received('90.000', { ingredientId: 'ing-telur', unit: 'BUTIR', note: null }),
          ],
          orderLines: [
            ordered(),
            ordered({ ingredientId: 'ing-telur', unit: 'BUTIR', unitPriceRupiah: '2000' }),
          ],
        }),
      ]),
    );

    expect(payload.kind).toBe('RETURN');
    expect(payload.totalClaimRupiah).toBe('340000');
    expect(payload.lines.map(({ kind, reason }) => [kind, reason])).toEqual([
      ['RETURN', 'RUSAK'],
      ['CREDIT_NOTE', 'KURANG'],
    ]);
  });

  it('memberi hash yang sama untuk urutan baris yang berbeda', () => {
    const lines = [
      received('92.000'),
      received('50.000', { ingredientId: 'ing-telur' }),
      received('80.000'),
    ];
    const orderLines = [
      ordered({ unitPriceRupiah: '41000' }),
      ordered(),
      ordered({ ingredientId: 'ing-telur', unitPriceRupiah: '2000' }),
    ];
    const one = buildG3Payload(input([receipt({ lines, orderLines })]));
    const two = buildG3Payload(
      input([receipt({ lines: [...lines].reverse(), orderLines: [...orderLines].reverse() })]),
    );

    // The hash is sha256 of this string, so equal here is equal there.
    expect(canonicalJson(two.payload)).toBe(canonicalJson(one.payload));
    // Dua harga untuk satu bahan: yang diklaim tidak pernah lebih dari yang pasti.
    expect(one.payload.lines[0]?.unitPriceRupiah).toBe('40000');
  });

  it.each<[string, G3PayloadInput]>([
    ['tidak ada selisih', input([receipt({ status: 'COMPLETE', lines: [received('100.000')] })])],
    ['barang diterima lebih', input([receipt({ lines: [received('101.000')] })])],
    ['penerimaan tidak ditemukan', input([])],
    ['sudah punya klaim aktif', input([receipt({ activeClaimStatus: 'SENT' })])],
    ['bahan tidak ada di PO', input([receipt({ orderLines: [] })])],
    ['satuan PO berbeda', input([receipt({ orderLines: [ordered({ unit: 'PCS' })] })])],
    ['tanpa target', input([receipt()], { targets: [] })],
    ['lebih dari satu target', input([receipt()], { targets: [PO, 'PO-2'] })],
  ])('menolak saat %s', (_name, request) => {
    expect(codeOf(request)).toBe('APPROVAL_TARGET_EMPTY');
    // Sesudah disetujui, keadaan yang sama berarti isinya berubah.
    expect(codeOf({ ...request, isRebuild: true })).toBe('APPROVAL_HASH_MISMATCH');
  });

  it('mengambil penerimaan tertua yang masih bisa diklaim', () => {
    const later = receipt({ id: 'gr-3', receivedAt: new Date('2026-12-20T00:00:00.000Z') });
    const claimed = receipt({ id: 'gr-0', activeClaimStatus: 'QUEUED' });
    const { payload } = buildG3Payload(input([later, receipt({ id: 'gr-2' }), claimed]));

    expect(payload.goodsReceiptId).toBe('gr-2');
  });
});
