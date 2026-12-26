import type { AgentStepDetail } from '@dapurjaga/shared';
import { describe, expect, it } from 'vitest';

import {
  deriveAgenticPhases,
  extractWorkspaceArtifacts,
  formatBasisPointsPercent,
  formatQuantityDisplay,
} from './extract-artifacts';
import type { GateBannerData } from './gate-banner';
import type { TimelineStep } from './tool-call-list';

function makeStepDetail(overrides: Partial<AgentStepDetail>): AgentStepDetail {
  return {
    sequence: 1,
    type: 'TOOL_CALL',
    toolName: 'compute_requirements',
    args: {},
    result: {},
    ok: true,
    errorCode: null,
    errorMessage: null,
    model: 'gemini-2.5-flash',
    promptTokens: 100,
    responseTokens: 50,
    thoughtTokens: null,
    // Added by KAN-43: the model turn's own time, and how much of it was spent
    // waiting on a per-minute quota. A tool call keeps both at null.
    modelDurationMs: null,
    quotaWaitMs: null,
    startedAt: '2027-01-03T17:00:00.000Z',
    durationMs: 120,
    at: '2027-01-03T17:00:01.000Z',
    summary: 'Selesai',
    ...overrides,
  };
}

function makeTimelineStep(overrides: Partial<TimelineStep>): TimelineStep {
  return {
    sequence: 1,
    toolName: 'compute_requirements',
    status: 'ok',
    summary: 'compute_requirements selesai',
    durationMs: 100,
    errorCode: null,
    at: '2027-01-03T17:00:01.000Z',
    ...overrides,
  };
}

describe('formatBasisPointsPercent & formatQuantityDisplay', () => {
  it('formats basis points cleanly without float artifacts', () => {
    expect(formatBasisPointsPercent('6500')).toBe('65%');
    expect(formatBasisPointsPercent('3450')).toBe('34,5%');
    expect(formatBasisPointsPercent('1825')).toBe('18,25%');
    expect(formatBasisPointsPercent('not-a-number')).toBeNull();
    expect(formatBasisPointsPercent(null)).toBeNull();
  });

  it('formats 3-decimal quantity strings into concise Indonesian quantities', () => {
    expect(formatQuantityDisplay('1500.000')).toBe('1.500');
    expect(formatQuantityDisplay('12.500')).toBe('12,5');
    expect(formatQuantityDisplay('0.250')).toBe('0,25');
  });
});

describe('extractWorkspaceArtifacts', () => {
  it('extracts live structured DB outputs across requirements, sourcing, compliance, and gate', () => {
    const stepDetails: readonly AgentStepDetail[] = [
      makeStepDetail({
        sequence: 1,
        toolName: 'compute_requirements',
        result: {
          periodId: 'p-1',
          serviceDates: ['2027-01-04'],
          dayCount: 1,
          lineCount: 6,
          truncated: false,
          lines: [
            {
              ingredientId: 'ing-1',
              ingredientCode: 'BERAS_MEDIUM',
              name: 'Beras Medium',
              unit: 'KG',
              grossRequirement: '320.000',
              stock: '20.000',
              shortfall: '300.000',
            },
            {
              ingredientId: 'ing-2',
              ingredientCode: 'TELUR_AYAM',
              name: 'Telur Ayam Ras',
              unit: 'KG',
              grossRequirement: '185.500',
              stock: '5.500',
              shortfall: '180.000',
            },
          ],
        },
      }),
      makeStepDetail({
        sequence: 2,
        toolName: 'get_inventory',
        result: { count: 14, truncated: false, items: [] },
      }),
      makeStepDetail({
        sequence: 3,
        toolName: 'request_quotes',
        result: {
          rfqDate: '2027-01-03',
          ingredientCodes: ['BERAS_MEDIUM', 'TELUR_AYAM'],
          supplierCount: 9,
          contactedCount: 8,
          rateLimitedCount: 1,
          respondedCount: 7,
          rejectedCount: 0,
          awaitingCount: 1,
          suppliers: [],
        },
      }),
      makeStepDetail({
        sequence: 4,
        toolName: 'collect_quotes',
        result: {
          quoteCount: 22,
          offerCount: 19,
          truncated: false,
          perIngredient: [],
          offers: [],
        },
      }),
      makeStepDetail({
        sequence: 5,
        toolName: 'allocate_suppliers',
        result: {
          status: 'OK',
          metrics: {
            supplierCount: 5,
            maxShareBasisPoints: '2400',
            localShareBasisPoints: '6800',
            totalAmountRupiah: '25776112',
            lineCount: 15,
          },
          poDraftCount: 5,
          poDraftIds: ['po-1', 'po-2', 'po-3', 'po-4', 'po-5'],
          needsExceptionCount: 0,
          unmet: [],
          reasons: [],
          truncated: false,
        },
      }),
      makeStepDetail({
        sequence: 6,
        toolName: 'check_compliance',
        result: {
          verdict: 'BLOCKED',
          counts: { PASS: 7, WARN: 0, HOLD: 0, BLOCK: 0, REJECT: 1 },
          resultCount: 8,
          findings: [
            {
              rule: 'R4',
              outcome: 'REJECT',
              exceptionAllowed: false,
              excepted: false,
              subject: { ingredientCode: 'MINYAK_SUBSIDI' },
              code: 'PROHIBITED_ITEM',
              facts: {},
            },
          ],
          truncated: false,
        },
      }),
      makeStepDetail({
        sequence: 7,
        toolName: 'check_compliance',
        result: {
          verdict: 'PASS',
          counts: { PASS: 8, WARN: 0, HOLD: 0, BLOCK: 0, REJECT: 0 },
          resultCount: 8,
          findings: [],
          truncated: false,
        },
      }),
      makeStepDetail({
        sequence: 8,
        toolName: 'request_approval',
        result: {
          approvalId: 'apr-1',
          gate: 'G1',
          status: 'WAITING_APPROVAL',
          summary: 'G1 · Kirim 5 PO, total Rp25.776.112',
          payloadHash: 'a'.repeat(64),
          expiresAt: '2027-01-04T15:00:00.000Z',
          requiredRoles: ['KEPALA_SPPG'],
        },
      }),
    ];

    const snapshot = extractWorkspaceArtifacts({
      stepDetails,
      timelineSteps: [],
      gateBanner: null,
    });

    expect(snapshot.requirements.status).toBe('ready');
    expect(snapshot.requirements.itemCount).toBe(6);
    expect(snapshot.requirements.stockItemCount).toBe(14);
    expect(snapshot.requirements.highlights[0]).toEqual({
      code: 'BERAS_MEDIUM',
      name: 'Beras Medium',
      quantity: '300',
      unit: 'kg',
      stock: '20',
    });

    expect(snapshot.sourcing.status).toBe('ready');
    expect(snapshot.sourcing.suppliersContacted).toBe(8);
    expect(snapshot.sourcing.quotesCollected).toBe(22);
    expect(snapshot.sourcing.validOffers).toBe(19);
    expect(snapshot.sourcing.poDraftCount).toBe(5);
    expect(snapshot.sourcing.allocatedSupplierCount).toBe(5);
    expect(snapshot.sourcing.localSharePercent).toBe('68%');
    expect(snapshot.sourcing.totalAmountRupiah).toBe('25776112');

    expect(snapshot.compliance.status).toBe('ready');
    expect(snapshot.compliance.verdict).toBe('PASS');
    expect(snapshot.compliance.checkedCount).toBe(8);
    expect(snapshot.compliance.failedRuleCodes).toEqual([]);
    expect(snapshot.compliance.autoRecovered).toBe(true);

    expect(snapshot.gate.status).toBe('waiting');
    expect(snapshot.gate.approvalId).toBe('apr-1');
    expect(snapshot.gate.requiredRoles).toEqual(['KEPALA_SPPG']);
    expect(snapshot.gate.nextActionHint).toContain('kirim PO otomatis');
  });

  it('falls back cleanly to SSE timeline steps and gate banner in demo mode', () => {
    const timelineSteps: readonly TimelineStep[] = [
      makeTimelineStep({
        sequence: 1,
        toolName: 'compute_requirements',
        summary: 'Kebutuhan siap',
      }),
      makeTimelineStep({ sequence: 2, toolName: 'allocate_suppliers', summary: 'Alokasi selesai' }),
      makeTimelineStep({
        sequence: 3,
        toolName: 'check_compliance',
        summary: 'NEEDS_EXCEPTION: R1 melebihi batas harga',
      }),
    ];
    const gateBanner: GateBannerData = {
      approvalId: 'apr-demo',
      gate: 'G1',
      summary: 'G1 · Kirim 15 PO, total Rp25.776.112',
      payloadHash: '0'.repeat(64),
      expiresAt: '2027-01-04T15:00:00.000Z',
      requiredRoles: ['KEPALA_SPPG'],
    };

    const snapshot = extractWorkspaceArtifacts({
      stepDetails: [],
      timelineSteps,
      gateBanner,
    });

    expect(snapshot.requirements.status).toBe('ready');
    expect(snapshot.requirements.summaryFallback).toBe('Kebutuhan siap');
    expect(snapshot.sourcing.status).toBe('ready');
    expect(snapshot.compliance.verdict).toBe('NEEDS_EXCEPTION');
    expect(snapshot.compliance.level).toBe('warn');
    expect(snapshot.gate.status).toBe('waiting');
    expect(snapshot.gate.summary).toBe('G1 · Kirim 15 PO, total Rp25.776.112');
  });

  it('reflects rejected decision on the gate artifact with revision loop hint', () => {
    const gateBanner: GateBannerData = {
      approvalId: 'apr-2',
      gate: 'G1',
      summary: 'G1 · Kirim 5 PO',
      payloadHash: 'b'.repeat(64),
      expiresAt: '2027-01-04T15:00:00.000Z',
      requiredRoles: ['KEPALA_SPPG'],
      decided: {
        status: 'REJECTED',
        decision: 'REJECT',
        decidedByRole: 'KEPALA_SPPG',
        reason: 'Tambah porsi pemasok lokal',
      },
    };

    const snapshot = extractWorkspaceArtifacts({
      stepDetails: [],
      timelineSteps: [],
      gateBanner,
    });

    expect(snapshot.gate.status).toBe('rejected');
    expect(snapshot.gate.decisionReason).toBe('Tambah porsi pemasok lokal');
    expect(snapshot.gate.nextActionHint).toContain('revisi');
  });
});

describe('deriveAgenticPhases', () => {
  it('advances across the 4 closed-loop phases as tools and human gates progress', () => {
    const waitingPhases = deriveAgenticPhases({
      timelineSteps: [
        makeTimelineStep({ sequence: 1, toolName: 'get_menu_plan' }),
        makeTimelineStep({ sequence: 2, toolName: 'allocate_suppliers' }),
        makeTimelineStep({ sequence: 3, toolName: 'request_approval' }),
      ],
      gateBanner: {
        approvalId: 'apr-1',
        gate: 'G1',
        summary: 'G1 · Kirim 5 PO',
        payloadHash: '0'.repeat(64),
        expiresAt: '2027-01-04T15:00:00.000Z',
        requiredRoles: ['KEPALA_SPPG'],
      },
      terminalNote: null,
    });

    expect(waitingPhases.map((p) => p.state)).toEqual(['done', 'done', 'waiting', 'upcoming']);

    const finishedPhases = deriveAgenticPhases({
      timelineSteps: [
        makeTimelineStep({ sequence: 1, toolName: 'get_menu_plan' }),
        makeTimelineStep({ sequence: 2, toolName: 'allocate_suppliers' }),
        makeTimelineStep({ sequence: 3, toolName: 'request_approval' }),
        makeTimelineStep({ sequence: 4, toolName: 'send_purchase_orders' }),
      ],
      gateBanner: null,
      terminalNote: { kind: 'pass', title: 'Selesai', body: 'PO terkirim' },
    });

    expect(finishedPhases.map((p) => p.state)).toEqual(['done', 'done', 'done', 'done']);
  });
});
