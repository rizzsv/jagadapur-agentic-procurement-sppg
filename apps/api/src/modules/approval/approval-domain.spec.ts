import {
  APPROVAL_TTL_HOURS,
  requiredRolesFor,
  G2ApprovalPayloadSchema,
  type ApprovalStatus,
  type G2PriceComparison,
  type RuleResult,
} from '@dapurjaga/shared';

import { hashPayload } from '../../common/hashing/payload-hash.js';

import {
  canTransitionApproval,
  transitionApproval,
  ApprovalTransitionError,
} from './domain/approval-state.js';
import { assertCanDecide, awaitingRoles, resolveApprovalStatus } from './domain/decision-rules.js';
import { ApprovalError, isApprovalError } from './domain/errors.js';
import { approvalExpiresAt, hasExpired, needsExpiry } from './domain/expiry.js';
import { buildG1Payload, type G1DraftOrder } from './domain/g1-payload.js';
import { buildG2Payload } from './domain/g2-payload.js';

/**
 * The approval gate's rules, tested where they are decided (T-38).
 *
 * Pure unit tests, no database and no clock of their own: every time in here is
 * passed in. That is the point of keeping these rules in `domain/` — "exactly
 * twelve hours" is a claim that can only be proved by choosing the moment, and
 * a test that read the wall clock could not choose it.
 */

const CREATED_AT = new Date('2027-01-04T08:00:00.000Z');
const RINA = 'user-rina';
const DIMAS = 'user-dimas';
const MITRA = 'user-mitra';

function approval(overrides: Partial<Parameters<typeof assertCanDecide>[0]['approval']> = {}) {
  return {
    id: 'apr-1',
    status: 'PENDING' as ApprovalStatus,
    createdById: RINA,
    requiredRoles: requiredRolesFor('G1'),
    ...overrides,
  };
}

/**
 * Asserts that a refusal carries the code the error vocabulary promises.
 *
 * Written out rather than `toThrow(expect.objectContaining(...))`, because that
 * matcher is typed `any` and the lint rules reject it — but also because the
 * code *is* the assertion here: "it threw" would pass for the wrong refusal,
 * and which refusal it is is the whole contract (BACKEND.md §3).
 */
function expectRefusal(work: () => void, code: string): void {
  try {
    work();
  } catch (error) {
    expect(isApprovalError(error)).toBe(true);
    expect(isApprovalError(error) ? error.code : null).toBe(code);
    return;
  }
  throw new Error(`Diharapkan penolakan ${code}, tapi tidak ada yang dilempar`);
}

function line(overrides: Record<string, unknown> = {}) {
  return {
    lineId: 'l1',
    ingredientId: 'ing-beras',
    quantity: '120.000',
    unit: 'KG' as const,
    unitPriceRupiah: '13000',
    lineTotalRupiah: '1560000',
    channel: 'PORTAL_WAJIB' as const,
    listingName: 'Beras premium 25kg',
    serviceDate: '2027-01-04',
    ...overrides,
  };
}

function draft(overrides: Partial<G1DraftOrder> = {}): G1DraftOrder {
  return {
    id: 'po-1',
    number: 'PO-2027-0001',
    supplierCode: 'SUP-A',
    supplierName: 'CV Tani Makmur',
    totalRupiah: 1_560_000n,
    lines: [line()],
    ...overrides,
  };
}

const PAYLOAD_INPUT = {
  periodId: 'per-1',
  runId: 'run-1',
  ruleConfigVersion: 1,
  drafts: [draft()],
  ingredientCodeById: { 'ing-beras': 'BERAS-PREMIUM' },
  compliance: { verdict: 'PASS' as const, failedRuleCodes: [] },
};

describe('hash muatan persetujuan', () => {
  it('tidak berubah kalau urutan kunci berubah', () => {
    // The whole gate rests on this. `payloadHash` is what binds a signature to
    // a content, and if the hash moved when a field was written in another
    // order, then a payload nobody had touched would be refused at execution
    // and the control would be worthless (ADR-003).
    const built = buildG1Payload(PAYLOAD_INPUT);
    const reordered = Object.fromEntries(Object.entries(built.payload).reverse());

    expect(hashPayload(reordered)).toBe(hashPayload(built.payload));
  });

  it('memakai nilai rupiah sebagai string digit, bukan number', () => {
    // Money is `bigint` in this system and a string in every payload. A
    // serialised `number` would round 27.612.000 fine and a larger total not at
    // all, and the hash would then certify a figure that is not the figure.
    const built = buildG1Payload(PAYLOAD_INPUT);

    expect(built.payload.grandTotalRupiah).toBe('1560000');
    expect(typeof built.payload.orders[0]?.totalRupiah).toBe('string');
    expect(JSON.stringify(built.payload)).not.toContain('1560000.');
  });

  it('memberi hash berbeda ketika satu harga berubah', () => {
    const before = buildG1Payload(PAYLOAD_INPUT);
    const after = buildG1Payload({
      ...PAYLOAD_INPUT,
      drafts: [
        draft({
          totalRupiah: 1_600_000n,
          lines: [line({ unitPriceRupiah: '13334', lineTotalRupiah: '1600080' })],
        }),
      ],
    });

    expect(hashPayload(after.payload)).not.toBe(hashPayload(before.payload));
  });

  it('meringkas gerbang dengan jumlah PO dan total rupiah', () => {
    const built = buildG1Payload(PAYLOAD_INPUT);

    expect(built.summary).toBe('G1 · Kirim 1 PO, total Rp1.560.000');
  });

  it('menolak permintaan tanpa draf sama sekali', () => {
    expect(() => buildG1Payload({ ...PAYLOAD_INPUT, drafts: [] })).toThrow(ApprovalError);
  });
});

describe('mesin status persetujuan', () => {
  const allowed: readonly (readonly [ApprovalStatus, ApprovalStatus])[] = [
    ['PENDING', 'APPROVED'],
    ['PENDING', 'REJECTED'],
    ['PENDING', 'EXPIRED'],
    ['APPROVED', 'CONSUMED'],
    ['APPROVED', 'EXPIRED'],
  ];

  it.each(allowed)('mengizinkan %s -> %s', (from, to) => {
    expect(canTransitionApproval(from, to)).toBe(true);
    expect(transitionApproval(from, to)).toBe(to);
  });

  const forbidden: readonly (readonly [ApprovalStatus, ApprovalStatus])[] = [
    // The one that matters most: a spent approval can never become approved
    // again, which is what "single use" means in this table rather than only in
    // the `UPDATE` that enforces it.
    ['CONSUMED', 'APPROVED'],
    ['CONSUMED', 'PENDING'],
    ['REJECTED', 'APPROVED'],
    ['EXPIRED', 'APPROVED'],
    ['EXPIRED', 'CONSUMED'],
    ['PENDING', 'CONSUMED'],
    ['PENDING', 'PENDING'],
    ['APPROVED', 'REJECTED'],
  ];

  it.each(forbidden)('menolak %s -> %s', (from, to) => {
    expect(canTransitionApproval(from, to)).toBe(false);
    expect(() => transitionApproval(from, to)).toThrow(ApprovalTransitionError);
  });
});

describe('aturan peran penyetuju', () => {
  it('G1 cukup satu kepala SPPG', () => {
    expect(
      resolveApprovalStatus({
        requiredRoles: requiredRolesFor('G1'),
        decisions: [{ userId: DIMAS, role: 'KEPALA_SPPG', decision: 'APPROVE' }],
      }),
    ).toBe('APPROVED');
  });

  it('G4 belum disetujui kalau baru kepala SPPG yang tanda tangan', () => {
    // T-43 builds G4's own logic, but the two-approver rule is part of the
    // model now so that nothing has to migrate later. A gate that counted
    // signatures instead of roles would let one person sign twice.
    const decisions = [
      { userId: DIMAS, role: 'KEPALA_SPPG' as const, decision: 'APPROVE' as const },
    ];

    expect(resolveApprovalStatus({ requiredRoles: requiredRolesFor('G4'), decisions })).toBe(
      'PENDING',
    );
    expect(awaitingRoles({ requiredRoles: requiredRolesFor('G4'), decisions })).toEqual(['MITRA']);
  });

  it('G4 disetujui setelah kedua peran menyetujui', () => {
    expect(
      resolveApprovalStatus({
        requiredRoles: requiredRolesFor('G4'),
        decisions: [
          { userId: DIMAS, role: 'KEPALA_SPPG', decision: 'APPROVE' },
          { userId: MITRA, role: 'MITRA', decision: 'APPROVE' },
        ],
      }),
    ).toBe('APPROVED');
  });

  it('satu penolakan langsung menolak, walau peran lain menyetujui', () => {
    expect(
      resolveApprovalStatus({
        requiredRoles: requiredRolesFor('G4'),
        decisions: [
          { userId: DIMAS, role: 'KEPALA_SPPG', decision: 'APPROVE' },
          { userId: MITRA, role: 'MITRA', decision: 'REJECT' },
        ],
      }),
    ).toBe('REJECTED');
  });

  it('menolak penyetuju yang juga meminta', () => {
    expectRefusal(() => {
      assertCanDecide({
        approval: approval(),
        decider: { userId: RINA, role: 'KEPALA_SPPG' },
        existing: [],
      });
    }, 'SELF_APPROVAL_FORBIDDEN');
  });

  it('menolak peran yang tidak diminta gerbang ini', () => {
    expectRefusal(() => {
      assertCanDecide({
        approval: approval(),
        decider: { userId: MITRA, role: 'MITRA' },
        existing: [],
      });
    }, 'APPROVAL_ROLE_FORBIDDEN');
  });

  it('menolak orang yang sudah memutuskan sekali', () => {
    expectRefusal(() => {
      assertCanDecide({
        approval: approval(),
        decider: { userId: DIMAS, role: 'KEPALA_SPPG' },
        existing: [{ userId: DIMAS, role: 'KEPALA_SPPG', decision: 'APPROVE' }],
      });
    }, 'APPROVAL_ALREADY_DECIDED');
  });

  it('menolak keputusan atas persetujuan yang sudah dipakai', () => {
    expectRefusal(() => {
      assertCanDecide({
        approval: approval({ status: 'CONSUMED' }),
        decider: { userId: DIMAS, role: 'KEPALA_SPPG' },
        existing: [],
      });
    }, 'APPROVAL_CONSUMED');
  });
});

describe('batas 12 jam', () => {
  const expiresAt = approvalExpiresAt(CREATED_AT);

  it('jatuh tempo tepat 12 jam setelah dibuat', () => {
    expect(APPROVAL_TTL_HOURS).toBe(12);
    expect(expiresAt.toISOString()).toBe('2027-01-04T20:00:00.000Z');
  });

  it('masih berlaku pada detik ke-12 jam pas', () => {
    // The boundary is inclusive on purpose: an approval whose card says it is
    // valid until 20:00 must be usable at 20:00. Someone pressing approve on
    // the last second should not be told they are late.
    expect(hasExpired(expiresAt, new Date('2027-01-04T20:00:00.000Z'))).toBe(false);
  });

  it('kedaluwarsa satu detik sesudahnya', () => {
    expect(hasExpired(expiresAt, new Date('2027-01-04T20:00:01.000Z'))).toBe(true);
  });

  it('hanya PENDING dan APPROVED yang perlu dikedaluwarsakan', () => {
    const past = new Date('2027-01-05T09:00:00.000Z');

    expect(needsExpiry({ status: 'PENDING', expiresAt }, past)).toBe(true);
    expect(needsExpiry({ status: 'APPROVED', expiresAt }, past)).toBe(true);
    // Already spent: the action happened, and marking it expired afterwards
    // would rewrite history to say the purchase orders went out on a dead
    // approval.
    expect(needsExpiry({ status: 'CONSUMED', expiresAt }, past)).toBe(false);
    expect(needsExpiry({ status: 'REJECTED', expiresAt }, past)).toBe(false);
    expect(needsExpiry({ status: 'EXPIRED', expiresAt }, past)).toBe(false);
  });
});

/**
 * G2 (T-42): the gate that waives a finding, and therefore the one whose
 * payload has to pin *which* finding and *why*.
 */
describe('muatan G2', () => {
  function finding(overrides: Partial<RuleResult> = {}): RuleResult {
    return {
      rule: 'R1',
      outcome: 'BLOCK',
      exceptionAllowed: true,
      excepted: false,
      subject: { lineId: 'l1', ingredientCode: 'BERAS-PREMIUM' },
      code: 'PRICE_ABOVE_HET',
      facts: { unitPriceRupiah: '15000', ceilingRupiah: '13000' },
      ...overrides,
    };
  }

  const INPUT = {
    periodId: 'per-1',
    runId: 'run-1',
    ruleConfigVersion: 1,
    checkedSeq: 7,
    verdict: 'NEEDS_EXCEPTION' as const,
    findings: [finding()],
    reason: 'Harga beras naik setelah banjir; tidak ada pemasok lain yang menjual.',
  };

  it('memuat alasan agen di dalam payload', () => {
    // The reason is what the human signs. Outside the payload it could be
    // rewritten after approval without breaking the hash.
    const built = buildG2Payload(INPUT);

    expect(built.payload.exceptions).toHaveLength(1);
    expect(built.payload.exceptions[0]?.requestedReason).toBe(INPUT.reason);
    expect(built.summary).toContain('R1');
  });

  it('menolak temuan yang tidak boleh dikecualikan', () => {
    // R4 has no exception. A G2 card naming it would promise something the
    // rule engine refuses afterwards.
    expect(() =>
      buildG2Payload({
        ...INPUT,
        findings: [finding({ rule: 'R4', exceptionAllowed: false, code: 'FORBIDDEN_ITEM' })],
      }),
    ).toThrow(/tidak bisa dikecualikan/);
  });

  it('menolak himpunan kosong', () => {
    expect(() => buildG2Payload({ ...INPUT, findings: [] })).toThrow(/Tidak ada temuan/);
  });

  it('menandatangani selisih harga hitungan kode, terpisah dari alasan agen', () => {
    const subject = { poDraftId: 'po-1', lineId: 'l1', ingredientCode: 'BERAS-PREMIUM' };
    const comparison: G2PriceComparison = {
      supplierCode: 'SUP-MAHAL',
      supplierName: 'Pemasok mahal',
      supplierIsLocal: true,
      quantity: '562.970',
      unit: 'KG',
      unitPriceRupiah: '18178',
      referencePriceRupiah: '14900',
      referencePriceKind: 'HET',
      excessRupiah: '3278',
      excessBasisPoints: '2200',
      excessTotalRupiah: '1845416',
      cheaperOffers: [],
    };
    const input = { ...INPUT, findings: [finding({ subject })], reason: 'Sedikit di atas HET.' };
    const built = buildG2Payload({
      ...input,
      priceComparisons: [{ poDraftId: 'po-1', lineId: 'l1', comparison }],
    });

    expect(built.payload.exceptions[0]).toMatchObject({
      requestedReason: 'Sedikit di atas HET.',
      priceComparison: comparison,
    });
    expect(built.summary).toBe(
      'G2 · Pengecualian 1 temuan (R1), selisih harga terbesar Rp3.278 (22%)',
    );
    expect(G2ApprovalPayloadSchema.parse(built.payload)).toEqual(built.payload);

    // Pemeriksaan dari sebelum field ini ada harus menghasilkan byte yang sama.
    const legacy = buildG2Payload(input);
    expect(legacy.payload.exceptions[0]).not.toHaveProperty('priceComparison');
    expect(hashPayload(legacy.payload)).not.toBe(hashPayload(built.payload));
  });

  it('memberi hash berbeda ketika temuannya berbeda', () => {
    const before = buildG2Payload(INPUT);
    const after = buildG2Payload({
      ...INPUT,
      findings: [finding({ subject: { lineId: 'l2', ingredientCode: 'BERAS-PREMIUM' } })],
    });

    expect(hashPayload(before.payload)).not.toBe(hashPayload(after.payload));
  });
});

/**
 * Dua cacat yang ditemukan review (T-42).
 *
 * Keduanya lolos test pertama karena test pertama memanggil `buildG2Payload`
 * langsung dengan `reason` yang sudah benar dan `findings` yang sudah bersih.
 * Yang mengoper nilai itu adalah pemanggilnya, dan pemanggilnya yang salah.
 */
describe('G2: dua cacat dari review', () => {
  function finding(overrides: Partial<RuleResult> = {}): RuleResult {
    return {
      rule: 'R1',
      outcome: 'BLOCK',
      exceptionAllowed: true,
      excepted: false,
      subject: { lineId: 'l1', ingredientCode: 'BERAS-PREMIUM' },
      code: 'PRICE_ABOVE_HET',
      facts: { unitPriceRupiah: '15000' },
      ...overrides,
    };
  }

  const BASE = {
    periodId: 'per-1',
    runId: 'run-1',
    ruleConfigVersion: 1,
    checkedSeq: 7,
    verdict: 'NEEDS_EXCEPTION' as const,
  };

  it('menolak alasan kosong alih-alih mengirim requestedReason kosong', () => {
    // `requestedReason` wajib min(1) di skema. Payload yang tidak memenuhi
    // skemanya tidak boleh keluar dari builder: kartu G2 dengan alasan kosong
    // adalah tanda tangan atas kalimat yang tidak ada, dan gerbang akan
    // menolak hash-nya sendiri saat eksekusi.
    expect(() => buildG2Payload({ ...BASE, findings: [finding()], reason: '   ' })).toThrow(
      /alasan/i,
    );
  });

  it('menyaring temuan yang tidak bisa dikecualikan, bukan menggagalkan semuanya', () => {
    // Satu WARN dari aturan yang tidak bisa dikecualikan (R6) bukan alasan
    // untuk menolak waiver atas R1. Yang tidak boleh masuk hanya temuannya.
    const built = buildG2Payload({
      ...BASE,
      reason: 'Harga beras naik setelah banjir.',
      findings: [
        finding(),
        finding({ rule: 'R6', outcome: 'WARN', exceptionAllowed: false, code: 'OPS_ABOVE_CAP' }),
      ],
    });

    expect(built.payload.exceptions).toHaveLength(1);
    expect(built.payload.exceptions[0]?.rule).toBe('R1');
  });

  it('TIDAK menyaring temuan yang sudah excepted — itu yang merusak hash', () => {
    // Versi pertama test ini mengharapkan `excepted: true` dibuang, dan
    // harapan itulah yang membuat gate gagal terhadap dirinya sendiri. Payload
    // dibangun ulang saat eksekusi dari pemeriksaan terakhir; begitu G2
    // disetujui, pemeriksaan berikutnya menandai temuan itu `excepted: true`.
    // Kalau dibuang, payload kosong dan hash tidak cocok lagi.
    const built = buildG2Payload({
      ...BASE,
      reason: 'Harga beras naik setelah banjir.',
      findings: [finding(), finding({ excepted: true, subject: { lineId: 'l9' } })],
    });

    expect(built.payload.exceptions).toHaveLength(2);
  });

  it('menolak bila setelah disaring tidak ada temuan yang tersisa', () => {
    // R4 tidak bisa dikecualikan sama sekali, jadi pesannya menyebut aturannya
    // — itu lebih berguna bagi model daripada "tidak ada temuan", yang akan
    // membuatnya mencari temuan lain padahal masalahnya ada di aturan itu.
    expect(() =>
      buildG2Payload({
        ...BASE,
        reason: 'Harga beras naik setelah banjir.',
        findings: [finding({ rule: 'R4', exceptionAllowed: false, excepted: false })],
      }),
    ).toThrow(/R4 tidak bisa dikecualikan/);
  });
});
