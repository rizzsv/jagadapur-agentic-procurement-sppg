import type { PrismaClient } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { AgentHistoryReader } from '../modules/agent/application/agent-history.reader.js';
import { AgentEventBus } from '../modules/agent/infrastructure/agent-event.bus.js';
import { AgentRunRepository } from '../modules/agent/infrastructure/agent-run.repository.js';
import { ApprovalGateService } from '../modules/approval/application/approval-gate.service.js';
import { ApprovalSupport } from '../modules/approval/application/approval-support.js';
import { ApprovalToolsService } from '../modules/approval/application/approval-tools.service.js';
import { ApprovalService } from '../modules/approval/application/approval.service.js';
import {
  ApprovalPayloadRegistry,
  G1PayloadBuilder,
  G2PayloadBuilder,
  G3PayloadBuilder,
  G4PayloadBuilder,
  G5PayloadBuilder,
} from '../modules/approval/application/payload-builder.js';
import { ApprovalSourceRepository } from '../modules/approval/infrastructure/approval-source.repository.js';
import { ApprovalRepository } from '../modules/approval/infrastructure/approval.repository.js';
import type { AuditService } from '../modules/audit/application/audit.service.js';
import { realAudit } from '../modules/audit/test-doubles.js';
import { InvoiceMatcher } from '../modules/invoice/application/invoice-matcher.service.js';
import { InvoiceToolsService } from '../modules/invoice/application/invoice-tools.service.js';
import { InvoiceRepository } from '../modules/invoice/infrastructure/invoice.repository.js';
import { MockMarketplaceService } from '../modules/mock/marketplace.service.js';
import { ConfigService } from '../config/config.service.js';
import { parseEnv } from '../config/env.schema.js';
import { MockPaymentService } from '../modules/mock/payment.service.js';
import { MockPriceService } from '../modules/mock/mock-price.service.js';
import { MockRuntime } from '../modules/mock/mock-runtime.js';
import { MockStateStore } from '../modules/mock/mock-state.store.js';
import { MockRepository } from '../modules/mock/mock.repository.js';
import { MockSupplierPortalService } from '../modules/mock/supplier-portal.service.js';
import { ClaimRepository } from '../modules/outbox/claim.repository.js';
import { ClaimSender } from '../modules/outbox/claim.sender.js';
import { ClaimToolsService } from '../modules/outbox/claim-tools.service.js';
import { OutboxChannels, OutboxDispatcher } from '../modules/outbox/outbox.dispatcher.js';
import { OutboxRepository } from '../modules/outbox/outbox.repository.js';
import { OutboxWorker } from '../modules/outbox/outbox.worker.js';
import { PaymentRepository } from '../modules/outbox/payment.repository.js';
import { PaymentSender } from '../modules/outbox/payment.sender.js';
import { PaymentToolsService } from '../modules/outbox/payment-tools.service.js';
import { PurchaseOrderToolsService } from '../modules/outbox/purchase-order-tools.service.js';
import { QuoteRepository } from '../modules/quote/quote.repository.js';
import { QuoteService } from '../modules/quote/quote.service.js';
import { ReportToolsService } from '../modules/report/application/report-tools.service.js';
import { PeriodReportRepository } from '../modules/report/infrastructure/period-report.repository.js';
import { RulesRepository } from '../modules/rules/rules.repository.js';
import { RulesService } from '../modules/rules/rules.service.js';
import { AllocationRepository } from '../modules/tools/allocation.repository.js';
import { AllocationService } from '../modules/tools/allocation.service.js';
import { ComplianceRepository } from '../modules/tools/compliance.repository.js';
import { ComplianceService } from '../modules/tools/compliance.service.js';
import { ReadToolsService } from '../modules/tools/read-tools.service.js';
import { SourcingDataService } from '../modules/tools/sourcing-data.service.js';
import { SourcingToolsService } from '../modules/tools/sourcing-tools.service.js';
import { ToolRegistryService } from '../modules/tools/tool-registry.service.js';
import { ToolsRepository } from '../modules/tools/tools.repository.js';

export interface AgentStack {
  audit: AuditService;
  rules: RulesService;
  tools: ToolRegistryService;
  runs: AgentRunRepository;
  history: AgentHistoryReader;
  approvals: ApprovalService;
  /** The supplier's side, so a test can watch it or make it fail. */
  portal: MockSupplierPortalService;
  /** The payment rail, so a test can count its calls or make it fail. */
  payments: MockPaymentService;
  channels: OutboxChannels;
  dispatcher: OutboxDispatcher;
  /** Sends after a commit, as in the app. Stop it before emptying the tables. */
  worker: OutboxWorker;
}

/**
 * Everything an agent run touches except the model, over one real database.
 *
 * Assembled by hand and wired as `ToolsModule` wires it, the gate's own tool
 * included. One pinned clock for all of it, so an approval's twelve hours and a
 * quote's validity are counted from the run's day and not from today.
 */
export function buildAgentStack(prisma: PrismaClient, now: Date): AgentStack {
  const db = prisma as unknown as PrismaService;
  const clock = (): Date => now;
  const audit = realAudit(db, clock);
  const rules = new RulesService(new RulesRepository(db));

  const mockRepository = new MockRepository(db);
  const prices = new MockPriceService(rules);
  const mockRuntime = new MockRuntime(new MockStateStore(), { now: clock });
  const portal = new MockSupplierPortalService(mockRepository, prices, mockRuntime);
  const payments = new MockPaymentService(
    mockRepository,
    mockRuntime,
    new ConfigService(parseEnv({ DATABASE_URL: 'postgresql://uji' })),
  );
  const market = new SourcingDataService(
    new MockMarketplaceService(mockRepository, prices),
    portal,
  );

  const reports = new PeriodReportRepository(db);
  const approvalSource = new ApprovalSourceRepository(db);
  const approvalRepository = new ApprovalRepository(db, audit);
  const support = new ApprovalSupport(
    new ApprovalPayloadRegistry({
      G1: new G1PayloadBuilder(approvalSource),
      G2: new G2PayloadBuilder(approvalSource),
      G3: new G3PayloadBuilder(approvalSource),
      G4: new G4PayloadBuilder(approvalSource),
      G5: new G5PayloadBuilder(reports, approvalSource),
    }),
    new AgentEventBus(() => undefined),
    clock,
  );
  const approvals = new ApprovalService(approvalRepository, approvalSource, support);

  const outbox = new OutboxRepository(db, audit);
  const paymentRows = new PaymentRepository(audit);
  const claimRows = new ClaimRepository(audit);
  const channels = new OutboxChannels(
    portal,
    new PaymentSender(paymentRows, payments),
    new ClaimSender(claimRows, portal),
  );
  const dispatcher = new OutboxDispatcher(outbox, channels);
  const worker = new OutboxWorker(dispatcher);

  const tools = new ToolRegistryService(
    [
      new ReadToolsService(new ToolsRepository(db), rules, market),
      new SourcingToolsService(new QuoteService(new QuoteRepository(db, audit), portal)),
      new AllocationService(new ToolsRepository(db), new AllocationRepository(db, audit), rules),
      new ComplianceService(new ComplianceRepository(db, audit), rules, market),
      new ApprovalToolsService(approvals),
      new PurchaseOrderToolsService(outbox, worker),
      new PaymentToolsService(paymentRows, worker),
      new ClaimToolsService(claimRows, worker),
      new InvoiceToolsService(
        new InvoiceMatcher(new InvoiceRepository(db, audit), claimRows, rules),
      ),
      new ReportToolsService(reports, audit),
    ],
    new ApprovalGateService(approvalRepository, approvals, support),
  );
  const runs = new AgentRunRepository(db, audit);
  const history = new AgentHistoryReader(runs, audit);
  return {
    audit,
    rules,
    tools,
    runs,
    history,
    approvals,
    portal,
    payments,
    channels,
    dispatcher,
    worker,
  };
}
