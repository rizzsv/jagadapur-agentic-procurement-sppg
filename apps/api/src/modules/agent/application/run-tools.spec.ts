import { readFileSync } from 'node:fs';

import { describe, expect, it } from '@jest/globals';
import { AgentPhaseSchema, type AgentPhase, type ToolName } from '@dapurjaga/shared';

import { ApprovalToolsService } from '../../approval/application/approval-tools.service.js';
import { InvoiceToolsService } from '../../invoice/application/invoice-tools.service.js';
import { ClaimToolsService } from '../../outbox/claim-tools.service.js';
import { PaymentToolsService } from '../../outbox/payment-tools.service.js';
import { PurchaseOrderToolsService } from '../../outbox/purchase-order-tools.service.js';
import { ReportToolsService } from '../../report/application/report-tools.service.js';
import { AllocationService } from '../../tools/allocation.service.js';
import { ComplianceService } from '../../tools/compliance.service.js';
import { ReadToolsService } from '../../tools/read-tools.service.js';
import { SourcingToolsService } from '../../tools/sourcing-tools.service.js';
import { ToolRegistryService } from '../../tools/tool-registry.service.js';
import { workingPhase } from '../domain/closing.js';
import { isToolOfRun } from '../domain/run-kind.js';

import {
  buildHarness,
  callTurn,
  emitTo,
  GIVE_UP,
  textTurn,
  VALID_PLAN,
  type Harness,
} from './__fixtures__/harness.js';

/**
 * Which tools each kind of run is given, in every phase (T-55 decision 5).
 *
 * The boundary that holds whatever a supplier writes. The expectation is the
 * table in AI_AGENT.md §3, so the documentation cannot drift from the code.
 */

const GOALS = {
  belanja: 'Siapkan belanja untuk 4 Januari 2027.',
  klaim: 'Tindak lanjuti barang kurang PO-2026-12-0007.',
  pembayaran: 'Bayar tagihan INV-SUP-BUAH-10-0021.',
  pencocokan: 'Cocokkan semua tagihan.',
  penutupan: 'Tutup periode 3',
} as const;
type RunKind = keyof typeof GOALS;
const KINDS = Object.keys(GOALS) as RunKind[];

interface Row {
  kind: RunKind;
  phase: AgentPhase;
  used: boolean;
  tools: string[];
}

/** Every handler there is, over nothing: one that ran would throw. */
function realRegistry(): ToolRegistryService {
  const none = undefined as never;
  return new ToolRegistryService([
    new ReadToolsService(none, none, none),
    new SourcingToolsService(none),
    new AllocationService(none, none, none),
    new ComplianceService(none, none, none),
    new ApprovalToolsService(none),
    new PurchaseOrderToolsService(none, none),
    new PaymentToolsService(none, none),
    new ClaimToolsService(none, none),
    new InvoiceToolsService(none),
    new ReportToolsService(none, none),
  ]);
}

function readDocumentedRows(): Row[] {
  const url = new URL('../../../../../../docs/AI_AGENT.md', import.meta.url);
  const [, table = ''] = readFileSync(url, 'utf8').split(
    /<!-- tool-per-run:(?:mulai|selesai) -->/u,
  );
  const [, , ...rows] = table.split('\n').filter((line) => line.startsWith('|'));
  return rows.flatMap((row) => {
    const [, kinds = '', phases = '', used = '', tools = ''] = row.split('|');
    return kinds.split(',').flatMap((kind) =>
      phases.split(',').map((phase) => ({
        kind: kind.trim() as RunKind,
        phase: AgentPhaseSchema.parse(phase.trim()),
        used: used.trim() === 'ya',
        tools: [...tools.matchAll(/`(\w+)`/gu)].map(([, name = '']) => name),
      })),
    );
  });
}

const DOCUMENTED = readDocumentedRows();
const registry = realRegistry();
const ALL_TOOLS = registry.getRegistry().map(({ name }) => name);
const EXTERNAL = registry
  .getRegistry()
  .filter(({ toolClass }) => toolClass === 'external')
  .map(({ name }) => name);

/** The rows in which a model's call is run, which leaves out planning. */
const ACTING = DOCUMENTED.filter(({ used, phase }) => used && phase !== 'PLAN').map(
  (row) => [`${row.kind} ${row.phase}`, row] as const,
);

/** One run of this kind, taken to this phase, in which the model makes these calls. */
async function runWith({ kind, phase }: Row, calls: readonly ToolName[]): Promise<Harness> {
  const turns = [...calls.map((name) => callTurn(name, {})), ...GIVE_UP];
  const resumed = phase === 'EXECUTE';
  const harness = buildHarness({
    turns: resumed ? turns : [textTurn(VALID_PLAN), ...turns],
    registry,
  });
  harness.input = { ...harness.input, goal: GOALS[kind], serviceDates: [] };
  await (resumed
    ? harness.orchestrator.resume(
        {
          ...harness.input,
          approval: {
            gate: 'G1',
            approvalId: 'apr-1',
            approved: true,
            reason: null,
            rejectionCount: 0,
          },
        },
        emitTo(harness),
      )
    : harness.orchestrator.run(harness.input, emitTo(harness)));
  return harness;
}

const errorCodes = (harness: Harness) =>
  harness.steps.filter(({ type }) => type === 'TOOL_CALL').map(({ errorCode }) => errorCode);

describe('tool per jenis run dan fase', () => {
  it('mendokumentasikan tiap jenis run di tiap fase, sekali', () => {
    const pairs = DOCUMENTED.map(({ kind, phase }) => `${kind} ${phase}`).sort();

    expect(pairs).toEqual(
      KINDS.flatMap((kind) => AgentPhaseSchema.options.map((phase) => `${kind} ${phase}`)).sort(),
    );
  });

  it.each(DOCUMENTED.map((row) => [`${row.kind} ${row.phase}`, row] as const))(
    '%s mendeklarasikan persis yang didokumentasikan',
    (_name, { kind, phase, tools }) => {
      const declared = registry
        .getDeclarations(phase)
        .map(({ name }) => name)
        // A plan is only written, so planning is not narrowed to the run.
        .filter((name) => phase === 'PLAN' || isToolOfRun(GOALS[kind], name));

      expect([...declared].sort()).toEqual([...tools].sort());
    },
  );

  it.each(KINDS)('run %s hanya bekerja di fase yang ditandai dipakai', (kind) => {
    const reached = new Set<AgentPhase>([
      'PLAN',
      ...(['NONE', 'REJECTED', 'APPROVED'] as const).map((gate) =>
        workingPhase({ gate, goal: GOALS[kind] }),
      ),
    ]);

    expect(
      DOCUMENTED.filter((row) => row.kind === kind && row.used).map(({ phase }) => phase),
    ).toEqual(AgentPhaseSchema.options.filter((phase) => reached.has(phase)));
  });

  it.each(ACTING)(
    '%s: model menerima daftar itu, dan tool lain dijawab TOOL_NOT_ALLOWED',
    async (_name, row) => {
      const outside = ALL_TOOLS.filter((name) => !row.tools.includes(name));

      const harness = await runWith(row, outside);

      const given = harness.llm.requests.at(-1)?.tools.map(({ name }) => name) ?? [];
      expect([...given].sort()).toEqual([...row.tools].sort());
      expect(errorCodes(harness)).toEqual(outside.map(() => 'TOOL_NOT_ALLOWED'));
    },
  );

  it.each(ACTING)(
    '%s: tool eksternal tanpa approval dijawab APPROVAL_REQUIRED',
    async (_name, row) => {
      const external = EXTERNAL.filter((name) => row.tools.includes(name));

      const harness = await runWith(row, external);

      expect(errorCodes(harness)).toEqual(external.map(() => 'APPROVAL_REQUIRED'));
    },
  );

  it('memiliki empat tool eksternal, masing-masing di satu jenis run', () => {
    const offered = EXTERNAL.map((name) => [
      name,
      ACTING.filter(([, { tools }]) => tools.includes(name)).map(([run]) => run),
    ]);

    expect(Object.fromEntries(offered)).toEqual({
      send_purchase_orders: ['belanja EXECUTE'],
      propose_return: ['klaim SETTLE'],
      schedule_payment: ['pembayaran SETTLE'],
      lock_period: ['penutupan CLOSE'],
    });
  });
});
