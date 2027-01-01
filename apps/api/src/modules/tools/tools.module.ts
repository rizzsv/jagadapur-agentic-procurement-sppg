import { Module } from '@nestjs/common';

import { ApprovalModule } from '../approval/approval.module.js';
import { ApprovalToolsService } from '../approval/application/approval-tools.service.js';
import { AuditModule } from '../audit/audit.module.js';
import { InvoiceToolsService } from '../invoice/application/invoice-tools.service.js';
import { InvoiceModule } from '../invoice/invoice.module.js';
import { MockModule } from '../mock/mock.module.js';
import { ClaimToolsService } from '../outbox/claim-tools.service.js';
import { OutboxModule } from '../outbox/outbox.module.js';
import { PaymentToolsService } from '../outbox/payment-tools.service.js';
import { PurchaseOrderToolsService } from '../outbox/purchase-order-tools.service.js';
import { QuoteModule } from '../quote/quote.module.js';
import { ReportToolsService } from '../report/application/report-tools.service.js';
import { ReportModule } from '../report/report.module.js';
import { RulesModule } from '../rules/rules.module.js';

import { AllocationRepository } from './allocation.repository.js';
import { AllocationService } from './allocation.service.js';
import { ComplianceRepository } from './compliance.repository.js';
import { ComplianceService } from './compliance.service.js';
import { ReadToolsService } from './read-tools.service.js';
import { SourcingDataService } from './sourcing-data.service.js';
import { SourcingToolsService } from './sourcing-tools.service.js';
import {
  ToolRegistryService,
  TOOL_REGISTRY_SOURCES,
  type ToolRegistrySource,
} from './tool-registry.service.js';
import { ToolsRepository } from './tools.repository.js';

/**
 * Agent tools (T-27, T-28, T-29, T-31). No controller: tools are called by the
 * orchestrator (T-32) through the executor (T-38), never over HTTP by a client.
 *
 * `ToolRegistryService` is the single lookup both of them will use; the services
 * behind it are split by what their handlers are allowed to do, not by
 * convenience: `ReadToolsService` writes nothing at all, `SourcingToolsService`
 * sends RFQs, and `AllocationService` is the only one that writes purchase
 * order drafts. `PurchaseOrderToolsService` comes from `OutboxModule` and only
 * queues what G1 approved (T-39); `PaymentToolsService` does the same for G4
 * (T-43) and `ClaimToolsService` for G3 (T-49). `InvoiceToolsService` writes what
 * matching a bill found and needs no gate (T-50). `ReportToolsService` drafts the
 * period report and locks the period once G5 is signed (T-51).
 *
 * `ApprovalModule` is imported for two things at once (T-38): `request_approval`
 * joins the registry like any other source, and `ApprovalGateService` is bound
 * to `APPROVAL_GATE`, which is what `runFromRegistry` consults before it lets an
 * `external` tool run at all. The dependency points this way and only this way
 * — the approval module imports no tools module — so the two can know about
 * each other without a cycle.
 */
@Module({
  imports: [
    ApprovalModule,
    AuditModule,
    RulesModule,
    MockModule,
    QuoteModule,
    OutboxModule,
    InvoiceModule,
    ReportModule,
  ],
  providers: [
    ToolsRepository,
    AllocationRepository,
    AllocationService,
    ComplianceRepository,
    ComplianceService,
    SourcingDataService,
    ReadToolsService,
    SourcingToolsService,
    {
      // A rest parameter, so adding a source is one line here and nothing in
      // `ToolRegistryService`, which only ever asks a source for its entries.
      provide: TOOL_REGISTRY_SOURCES,
      useFactory: (...sources: ToolRegistrySource[]): ToolRegistrySource[] => sources,
      inject: [
        ReadToolsService,
        SourcingToolsService,
        AllocationService,
        ComplianceService,
        ApprovalToolsService,
        PurchaseOrderToolsService,
        PaymentToolsService,
        ClaimToolsService,
        InvoiceToolsService,
        ReportToolsService,
      ],
    },
    ToolRegistryService,
  ],
  exports: [ReadToolsService, ComplianceService, AllocationService, ToolRegistryService],
})
export class ToolsModule {}
