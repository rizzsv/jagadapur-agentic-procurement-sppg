import type { AgentStepDetail, UserRole } from '@dapurjaga/shared';

import { classifyComplianceSummary, type ComplianceLevel } from './compliance-status';
import type { GateBannerData, TerminalNote } from './gate-banner';
import type { TimelineStep } from './tool-call-list';

export type ArtifactStatus = 'pending' | 'running' | 'ready';

export type ComplianceVerdictValue =
  'PASS' | 'PASS_WITH_WARNINGS' | 'NEEDS_EXCEPTION' | 'BLOCKED' | 'NOTHING_TO_CHECK';

export type AllocationStatusValue = 'OK' | 'OK_WITH_EXCEPTIONS' | 'INFEASIBLE';

export interface IngredientHighlight {
  readonly code: string;
  readonly name: string;
  readonly quantity: string;
  readonly unit: string;
  readonly stock: string | null;
}

export interface RequirementsArtifact {
  readonly status: ArtifactStatus;
  readonly serviceDates: readonly string[];
  readonly dayCount: number | null;
  readonly itemCount: number | null;
  readonly stockItemCount: number | null;
  readonly highlights: readonly IngredientHighlight[];
  readonly summaryFallback: string | null;
}

export interface SourcingArtifact {
  readonly status: ArtifactStatus;
  readonly suppliersContacted: number | null;
  readonly suppliersResponded: number | null;
  readonly quotesCollected: number | null;
  readonly validOffers: number | null;
  readonly poDraftCount: number | null;
  readonly allocatedSupplierCount: number | null;
  readonly localSharePercent: string | null;
  readonly maxSharePercent: string | null;
  readonly totalAmountRupiah: string | null;
  readonly allocationStatus: AllocationStatusValue | null;
  readonly summaryFallback: string | null;
}

export interface ComplianceArtifact {
  readonly status: ArtifactStatus;
  readonly verdict: ComplianceVerdictValue | null;
  readonly level: ComplianceLevel | null;
  readonly checkedCount: number | null;
  readonly failedRuleCodes: readonly string[];
  readonly autoRecovered: boolean;
  readonly checkCount: number;
  readonly summaryFallback: string | null;
}

export interface GateArtifact {
  readonly status: 'pending' | 'waiting' | 'approved' | 'rejected';
  readonly approvalId: string | null;
  readonly gate: string | null;
  readonly summary: string | null;
  readonly requiredRoles: readonly UserRole[];
  readonly nextActionHint: string;
  readonly decidedByRole: UserRole | null;
  readonly decisionReason: string | null;
}

export interface WorkspaceArtifactsSnapshot {
  readonly requirements: RequirementsArtifact;
  readonly sourcing: SourcingArtifact;
  readonly compliance: ComplianceArtifact;
  readonly gate: GateArtifact;
}

export type AgenticPhaseId = 'data' | 'agent' | 'human' | 'loop';
export type AgenticPhaseState = 'done' | 'active' | 'waiting' | 'error' | 'upcoming';

export interface AgenticPhaseItem {
  readonly id: AgenticPhaseId;
  readonly stepNumber: number;
  readonly label: string;
  readonly caption: string;
  readonly state: AgenticPhaseState;
}

export interface ExtractWorkspaceArtifactsInput {
  readonly stepDetails: readonly AgentStepDetail[];
  readonly timelineSteps: readonly TimelineStep[];
  readonly gateBanner: GateBannerData | null;
}

export interface DerivePhasesInput {
  readonly timelineSteps: readonly TimelineStep[];
  readonly gateBanner: GateBannerData | null;
  readonly terminalNote: TerminalNote | null;
}

const VALID_ROLES: ReadonlySet<string> = new Set([
  'PENGAWAS_KEUANGAN',
  'KEPALA_SPPG',
  'MITRA_YAYASAN',
]);

const VALID_VERDICTS: ReadonlySet<string> = new Set([
  'PASS',
  'PASS_WITH_WARNINGS',
  'NEEDS_EXCEPTION',
  'BLOCKED',
  'NOTHING_TO_CHECK',
]);

const VALID_ALLOCATION_STATUSES: ReadonlySet<string> = new Set([
  'OK',
  'OK_WITH_EXCEPTIONS',
  'INFEASIBLE',
]);

const DATA_TOOLS: ReadonlySet<string> = new Set([
  'get_menu_plan',
  'compute_requirements',
  'get_inventory',
  'search_catalog',
  'get_reference_price',
]);

const AGENT_TOOLS: ReadonlySet<string> = new Set([
  'list_suppliers',
  'request_quotes',
  'collect_quotes',
  'allocate_suppliers',
  'create_po_drafts',
  'check_compliance',
]);

const LOOP_TOOLS: ReadonlySet<string> = new Set([
  'send_purchase_orders',
  'propose_return',
  'match_invoice',
  'schedule_payment',
  'draft_period_report',
]);

const MAX_HIGHLIGHTS = 4;

const WHOLE_FORMATTER = new Intl.NumberFormat('id-ID', {
  style: 'decimal',
  useGrouping: true,
  maximumFractionDigits: 0,
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(obj: Record<string, unknown>, key: string): string | null {
  const val = obj[key];
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : null;
}

function readNumber(obj: Record<string, unknown>, key: string): number | null {
  const val = obj[key];
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

function readStringArray(obj: Record<string, unknown>, key: string): readonly string[] {
  const val = obj[key];
  if (!Array.isArray(val)) return [];
  return val.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
}

function readRecordArray(
  obj: Record<string, unknown>,
  key: string,
): readonly Record<string, unknown>[] {
  const val = obj[key];
  if (!Array.isArray(val)) return [];
  return val.filter(isRecord);
}

function readRoles(obj: Record<string, unknown>, key: string): readonly UserRole[] {
  return readStringArray(obj, key).filter((role): role is UserRole => VALID_ROLES.has(role));
}

export function formatBasisPointsPercent(raw: string | null): string | null {
  if (!raw || !/^\d+$/.test(raw)) return null;
  const bp = BigInt(raw);
  const whole = bp / 100n;
  const rem = (bp % 100n).toString().padStart(2, '0').replace(/0+$/, '');
  return rem.length > 0 ? `${whole.toString()},${rem}%` : `${whole.toString()}%`;
}

export function formatQuantityDisplay(raw: string): string {
  const trimmed = raw.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return trimmed;
  const [whole = '0', fraction = ''] = trimmed.split('.');
  const cleanFraction = fraction.replace(/0+$/, '');
  const groupedWhole = WHOLE_FORMATTER.format(BigInt(whole));
  return cleanFraction.length > 0 ? `${groupedWhole},${cleanFraction}` : groupedWhole;
}

function latestDetailFor(
  steps: readonly AgentStepDetail[],
  toolName: string,
): AgentStepDetail | null {
  const matching = steps.filter((s) => s.toolName === toolName && s.ok);
  return matching.at(-1) ?? null;
}

function resolveGroupStatus(
  timelineSteps: readonly TimelineStep[],
  tools: ReadonlySet<string>,
  hasStructuredData: boolean,
): { readonly status: ArtifactStatus; readonly summaryFallback: string | null } {
  const matching = timelineSteps.filter((s) => tools.has(s.toolName));
  if (matching.some((s) => s.status === 'running')) {
    return { status: 'running', summaryFallback: matching.at(-1)?.summary ?? null };
  }
  if (hasStructuredData || matching.length > 0) {
    return { status: 'ready', summaryFallback: matching.at(-1)?.summary ?? null };
  }
  return { status: 'pending', summaryFallback: null };
}

function parseRequirementHighlights(
  lines: readonly Record<string, unknown>[],
): readonly IngredientHighlight[] {
  const parsed: IngredientHighlight[] = [];
  for (const row of lines) {
    const code = readString(row, 'ingredientCode');
    const name = readString(row, 'name');
    const shortfall = readString(row, 'shortfall') ?? readString(row, 'grossRequirement');
    const unit = readString(row, 'unit');
    if (!code || !shortfall || !unit) continue;
    const stockRaw = readString(row, 'stock');
    parsed.push({
      code,
      name: name ?? code,
      quantity: formatQuantityDisplay(shortfall),
      unit: unit.toLowerCase(),
      stock: stockRaw ? formatQuantityDisplay(stockRaw) : null,
    });
  }
  const nonZero = parsed.filter((item) => item.quantity !== '0');
  return (nonZero.length > 0 ? nonZero : parsed).slice(0, MAX_HIGHLIGHTS);
}

function parseInventoryHighlights(
  items: readonly Record<string, unknown>[],
): readonly IngredientHighlight[] {
  const parsed: IngredientHighlight[] = [];
  for (const row of items.slice(0, MAX_HIGHLIGHTS)) {
    const code = readString(row, 'ingredientCode');
    const name = readString(row, 'name');
    const quantity = readString(row, 'quantity');
    const unit = readString(row, 'unit');
    if (!code || !quantity || !unit) continue;
    parsed.push({
      code,
      name: name ?? code,
      quantity: formatQuantityDisplay(quantity),
      unit: unit.toLowerCase(),
      stock: null,
    });
  }
  return parsed;
}

function extractRequirements(
  stepDetails: readonly AgentStepDetail[],
  timelineSteps: readonly TimelineStep[],
): RequirementsArtifact {
  const reqStep = latestDetailFor(stepDetails, 'compute_requirements');
  const menuStep = latestDetailFor(stepDetails, 'get_menu_plan');
  const invStep = latestDetailFor(stepDetails, 'get_inventory');

  const reqObj = reqStep && isRecord(reqStep.result) ? reqStep.result : null;
  const menuObj = menuStep && isRecord(menuStep.result) ? menuStep.result : null;
  const invObj = invStep && isRecord(invStep.result) ? invStep.result : null;

  const menuDays = menuObj ? readRecordArray(menuObj, 'days') : [];
  const menuDates = menuDays
    .map((d) => readString(d, 'serviceDate'))
    .filter((d): d is string => d !== null);
  const serviceDates = reqObj ? readStringArray(reqObj, 'serviceDates') : menuDates;

  const reqLines = reqObj ? readRecordArray(reqObj, 'lines') : [];
  const invItems = invObj ? readRecordArray(invObj, 'items') : [];
  const highlights =
    reqLines.length > 0 ? parseRequirementHighlights(reqLines) : parseInventoryHighlights(invItems);

  const itemCount = reqObj ? (readNumber(reqObj, 'lineCount') ?? reqLines.length) : null;
  const dayCount =
    (reqObj ? readNumber(reqObj, 'dayCount') : null) ??
    (menuObj ? readNumber(menuObj, 'dayCount') : null) ??
    (serviceDates.length > 0 ? serviceDates.length : null);
  const stockItemCount = invObj ? (readNumber(invObj, 'count') ?? invItems.length) : null;

  const hasData = reqObj !== null || menuObj !== null || invObj !== null;
  const { status, summaryFallback } = resolveGroupStatus(
    timelineSteps,
    new Set(['get_menu_plan', 'compute_requirements', 'get_inventory']),
    hasData,
  );

  return {
    status,
    serviceDates,
    dayCount,
    itemCount,
    stockItemCount,
    highlights,
    summaryFallback,
  };
}

function readDraftCount(
  allocObj: Record<string, unknown> | null,
  draftObj: Record<string, unknown> | null,
): number | null {
  if (allocObj) {
    const count = readNumber(allocObj, 'poDraftCount');
    if (count !== null) return count;
    const ids = readStringArray(allocObj, 'poDraftIds');
    if (ids.length > 0) return ids.length;
  }
  if (!draftObj) return null;
  return (
    readNumber(draftObj, 'poDraftCount') ??
    readNumber(draftObj, 'count') ??
    (readRecordArray(draftObj, 'drafts').length || null)
  );
}

function extractSourcing(
  stepDetails: readonly AgentStepDetail[],
  timelineSteps: readonly TimelineStep[],
): SourcingArtifact {
  const rfqStep = latestDetailFor(stepDetails, 'request_quotes');
  const quotesStep = latestDetailFor(stepDetails, 'collect_quotes');
  const allocStep = latestDetailFor(stepDetails, 'allocate_suppliers');
  const draftStep = latestDetailFor(stepDetails, 'create_po_drafts');

  const rfqObj = rfqStep && isRecord(rfqStep.result) ? rfqStep.result : null;
  const quotesObj = quotesStep && isRecord(quotesStep.result) ? quotesStep.result : null;
  const allocObj = allocStep && isRecord(allocStep.result) ? allocStep.result : null;
  const draftObj = draftStep && isRecord(draftStep.result) ? draftStep.result : null;
  const metrics = allocObj && isRecord(allocObj.metrics) ? allocObj.metrics : null;

  const rawAllocStatus = allocObj ? readString(allocObj, 'status') : null;
  const allocationStatus =
    rawAllocStatus && VALID_ALLOCATION_STATUSES.has(rawAllocStatus)
      ? (rawAllocStatus as AllocationStatusValue)
      : null;

  const hasData = rfqObj !== null || quotesObj !== null || allocObj !== null || draftObj !== null;
  const { status, summaryFallback } = resolveGroupStatus(
    timelineSteps,
    new Set(['request_quotes', 'collect_quotes', 'allocate_suppliers', 'create_po_drafts']),
    hasData,
  );

  return {
    status,
    suppliersContacted: rfqObj
      ? (readNumber(rfqObj, 'contactedCount') ?? readNumber(rfqObj, 'supplierCount'))
      : null,
    suppliersResponded: rfqObj ? readNumber(rfqObj, 'respondedCount') : null,
    quotesCollected: quotesObj ? readNumber(quotesObj, 'quoteCount') : null,
    validOffers: quotesObj ? readNumber(quotesObj, 'offerCount') : null,
    poDraftCount: readDraftCount(allocObj, draftObj),
    allocatedSupplierCount: metrics ? readNumber(metrics, 'supplierCount') : null,
    localSharePercent: metrics
      ? formatBasisPointsPercent(readString(metrics, 'localShareBasisPoints'))
      : null,
    maxSharePercent: metrics
      ? formatBasisPointsPercent(readString(metrics, 'maxShareBasisPoints'))
      : null,
    totalAmountRupiah: metrics ? readString(metrics, 'totalAmountRupiah') : null,
    allocationStatus,
    summaryFallback,
  };
}

function verdictToLevel(verdict: ComplianceVerdictValue): ComplianceLevel {
  if (verdict === 'BLOCKED') return 'fail';
  if (verdict === 'NEEDS_EXCEPTION' || verdict === 'PASS_WITH_WARNINGS') return 'warn';
  return 'pass';
}

function inferVerdictFromSummary(ok: boolean, summary: string): ComplianceVerdictValue {
  if (/BLOCKED/i.test(summary)) return 'BLOCKED';
  if (/NEEDS_EXCEPTION/i.test(summary)) return 'NEEDS_EXCEPTION';
  if (/PASS_WITH_WARNINGS/i.test(summary)) return 'PASS_WITH_WARNINGS';
  const level = classifyComplianceSummary(ok, summary);
  if (level === 'fail') return 'BLOCKED';
  if (level === 'warn') return 'NEEDS_EXCEPTION';
  return 'PASS';
}

function extractRuleCodes(obj: Record<string, unknown>): readonly string[] {
  const findings = readRecordArray(obj, 'findings');
  const codes = new Set<string>();
  for (const finding of findings) {
    if (finding.excepted === true) continue;
    const rule = readString(finding, 'rule');
    if (rule) codes.add(rule);
  }
  return [...codes].sort();
}

function extractCompliance(
  stepDetails: readonly AgentStepDetail[],
  timelineSteps: readonly TimelineStep[],
): ComplianceArtifact {
  const detailChecks = stepDetails.filter((s) => s.toolName === 'check_compliance');
  const timelineChecks = timelineSteps.filter((s) => s.toolName === 'check_compliance');
  const running = timelineChecks.some((s) => s.status === 'running');

  if (detailChecks.length > 0) {
    const levels: ComplianceLevel[] = [];
    let verdict: ComplianceVerdictValue | null = null;
    let checkedCount: number | null = null;
    let failedRuleCodes: readonly string[] = [];

    for (const step of detailChecks) {
      const obj = isRecord(step.result) ? step.result : null;
      const rawVerdict = obj ? readString(obj, 'verdict') : null;
      const stepVerdict: ComplianceVerdictValue =
        rawVerdict && VALID_VERDICTS.has(rawVerdict)
          ? (rawVerdict as ComplianceVerdictValue)
          : inferVerdictFromSummary(step.ok, step.summary);
      verdict = stepVerdict;
      levels.push(verdictToLevel(stepVerdict));
      checkedCount = obj ? readNumber(obj, 'resultCount') : checkedCount;
      failedRuleCodes = obj ? extractRuleCodes(obj) : [];
    }

    const latestLevel = levels.at(-1) ?? null;
    const autoRecovered =
      latestLevel === 'pass' && levels.slice(0, -1).some((lvl) => lvl === 'fail' || lvl === 'warn');

    return {
      status: running ? 'running' : 'ready',
      verdict,
      level: latestLevel,
      checkedCount,
      failedRuleCodes,
      autoRecovered,
      checkCount: detailChecks.length,
      summaryFallback: detailChecks.at(-1)?.summary ?? null,
    };
  }

  const doneTimeline = timelineChecks.filter((s) => s.status !== 'running');
  if (doneTimeline.length === 0) {
    return {
      status: running ? 'running' : 'pending',
      verdict: null,
      level: null,
      checkedCount: null,
      failedRuleCodes: [],
      autoRecovered: false,
      checkCount: 0,
      summaryFallback: timelineChecks.at(-1)?.summary ?? null,
    };
  }

  const levels = doneTimeline.map((s) => classifyComplianceSummary(s.status === 'ok', s.summary));
  const latest = doneTimeline.at(-1);
  const verdict = latest ? inferVerdictFromSummary(latest.status === 'ok', latest.summary) : null;
  const autoRecovered =
    levels.at(-1) === 'pass' && levels.slice(0, -1).some((lvl) => lvl === 'fail' || lvl === 'warn');

  return {
    status: running ? 'running' : 'ready',
    verdict,
    level: levels.at(-1) ?? null,
    checkedCount: null,
    failedRuleCodes: [],
    autoRecovered,
    checkCount: doneTimeline.length,
    summaryFallback: latest?.summary ?? null,
  };
}

const DEFAULT_GATE_HINT = 'Disetujui → Agen kirim PO otomatis · Ditolak → Agen revisi otomatis';

function extractGate(
  stepDetails: readonly AgentStepDetail[],
  gateBanner: GateBannerData | null,
): GateArtifact {
  const reqStep = latestDetailFor(stepDetails, 'request_approval');
  const reqObj = reqStep && isRecord(reqStep.result) ? reqStep.result : null;

  const approvalId = gateBanner?.approvalId ?? (reqObj ? readString(reqObj, 'approvalId') : null);
  const gate = gateBanner?.gate ?? (reqObj ? readString(reqObj, 'gate') : null);
  const summary = gateBanner?.summary ?? (reqObj ? readString(reqObj, 'summary') : null);
  const requiredRoles = gateBanner
    ? gateBanner.requiredRoles
    : reqObj
      ? readRoles(reqObj, 'requiredRoles')
      : [];

  if (gateBanner?.decided) {
    const approved = gateBanner.decided.decision === 'APPROVE';
    return {
      status: approved ? 'approved' : 'rejected',
      approvalId,
      gate,
      summary,
      requiredRoles,
      nextActionHint: approved
        ? 'Disetujui — agen mengirim pesanan ke pemasok secara otomatis'
        : 'Ditolak — agen menyusun revisi sesuai catatan penyetuju',
      decidedByRole: gateBanner.decided.decidedByRole,
      decisionReason: gateBanner.decided.reason,
    };
  }

  if (approvalId || gate) {
    return {
      status: 'waiting',
      approvalId,
      gate,
      summary,
      requiredRoles,
      nextActionHint: DEFAULT_GATE_HINT,
      decidedByRole: null,
      decisionReason: null,
    };
  }

  return {
    status: 'pending',
    approvalId: null,
    gate: null,
    summary: null,
    requiredRoles: [],
    nextActionHint: DEFAULT_GATE_HINT,
    decidedByRole: null,
    decisionReason: null,
  };
}

export function extractWorkspaceArtifacts(
  input: ExtractWorkspaceArtifactsInput,
): WorkspaceArtifactsSnapshot {
  return {
    requirements: extractRequirements(input.stepDetails, input.timelineSteps),
    sourcing: extractSourcing(input.stepDetails, input.timelineSteps),
    compliance: extractCompliance(input.stepDetails, input.timelineSteps),
    gate: extractGate(input.stepDetails, input.gateBanner),
  };
}

export function deriveAgenticPhases(input: DerivePhasesInput): readonly AgenticPhaseItem[] {
  const { timelineSteps, gateBanner, terminalNote } = input;
  const hasData = timelineSteps.some((s) => DATA_TOOLS.has(s.toolName));
  const dataRunning = timelineSteps.some(
    (s) => DATA_TOOLS.has(s.toolName) && s.status === 'running',
  );
  const hasAgent = timelineSteps.some((s) => AGENT_TOOLS.has(s.toolName));
  const agentRunning = timelineSteps.some(
    (s) => AGENT_TOOLS.has(s.toolName) && s.status === 'running',
  );
  const hasGate =
    gateBanner !== null || timelineSteps.some((s) => s.toolName === 'request_approval');
  const gateDecided = gateBanner?.decided !== undefined;
  const hasLoop = timelineSteps.some((s) => LOOP_TOOLS.has(s.toolName));
  const loopRunning = timelineSteps.some(
    (s) => LOOP_TOOLS.has(s.toolName) && s.status === 'running',
  );
  const failed = terminalNote?.kind === 'fail';
  const passed = terminalNote?.kind === 'pass';

  const dataState: AgenticPhaseState =
    hasAgent || hasGate || hasLoop || passed
      ? 'done'
      : dataRunning
        ? 'active'
        : hasData
          ? failed
            ? 'error'
            : 'done'
          : failed
            ? 'error'
            : 'active';

  const agentState: AgenticPhaseState =
    hasGate || hasLoop || passed
      ? 'done'
      : agentRunning
        ? 'active'
        : hasAgent
          ? failed
            ? 'error'
            : 'done'
          : 'upcoming';

  const humanState: AgenticPhaseState =
    gateDecided || hasLoop || passed
      ? 'done'
      : hasGate
        ? failed
          ? 'error'
          : 'waiting'
        : 'upcoming';

  const loopState: AgenticPhaseState = passed
    ? 'done'
    : loopRunning || (gateDecided && !failed)
      ? 'active'
      : hasLoop
        ? failed
          ? 'error'
          : 'done'
        : 'upcoming';

  return [
    {
      id: 'data',
      stepNumber: 1,
      label: 'Data Dapur',
      caption: 'Menu, porsi & stok',
      state: dataState,
    },
    {
      id: 'agent',
      stepNumber: 2,
      label: 'Kerja Agen',
      caption: 'RFQ, alokasi & aturan',
      state: agentState,
    },
    {
      id: 'human',
      stepNumber: 3,
      label: 'Izin Manusia',
      caption: 'Tinjau & putuskan',
      state: humanState,
    },
    {
      id: 'loop',
      stepNumber: 4,
      label: 'Eksekusi / Revisi',
      caption: 'Kirim PO atau perbaiki',
      state: loopState,
    },
  ];
}
