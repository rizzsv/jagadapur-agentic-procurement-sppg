import { Module } from '@nestjs/common';

import { AgentEventsModule } from '../agent/agent-events.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { ReportModule } from '../report/report.module.js';
import { AuthModule } from '../auth/auth.module.js';

import { ActiveUserGuard } from '../../common/guards/active-user.guard.js';
import { APPROVAL_GATE } from '../tools/tool-registry.js';

import { ApprovalGateService } from './application/approval-gate.service.js';
import { ApprovalService } from './application/approval.service.js';
import { APPROVAL_CLOCK, ApprovalSupport } from './application/approval-support.js';
import { ApprovalToolsService } from './application/approval-tools.service.js';
import {
  APPROVAL_PAYLOAD_BUILDERS,
  ApprovalPayloadRegistry,
  G1PayloadBuilder,
  G2PayloadBuilder,
  G3PayloadBuilder,
  G4PayloadBuilder,
  G5PayloadBuilder,
  type ApprovalPayloadBuilderMap,
} from './application/payload-builder.js';
import { ApprovalRepository } from './infrastructure/approval.repository.js';
import { ApprovalSourceRepository } from './infrastructure/approval-source.repository.js';
import { ApprovalController } from './presentation/approval.controller.js';

/**
 * The approval gate (T-38, KAN-26).
 *
 * It imports no tools module and must not: `ToolsModule` imports *this* one, to
 * pick up `request_approval` and to bind the executor's gate. The only thing
 * taken from the tools side is `tool-registry.ts` itself — `defineTool` and the
 * `APPROVAL_GATE` token — which depends on nothing in this module, so the file
 * graph stays acyclic even though the two modules know about each other.
 *
 * `AgentEventsModule` rather than `AgentModule`, for the same reason: the gate
 * announces `approval.decided` on the run's stream, and importing the whole
 * agent module would close the loop (`AgentModule` → `ToolsModule` → here).
 */
@Module({
  imports: [AuditModule, AuthModule, AgentEventsModule, ReportModule],
  controllers: [ApprovalController],
  providers: [
    ApprovalRepository,
    ApprovalSourceRepository,
    G1PayloadBuilder,
    G2PayloadBuilder,
    G3PayloadBuilder,
    G4PayloadBuilder,
    G5PayloadBuilder,
    {
      // One builder per gate (decision 4).
      provide: APPROVAL_PAYLOAD_BUILDERS,
      useFactory: (
        ...[G1, G2, G3, G4, G5]: [
          G1PayloadBuilder,
          G2PayloadBuilder,
          G3PayloadBuilder,
          G4PayloadBuilder,
          G5PayloadBuilder,
        ]
      ): ApprovalPayloadBuilderMap => ({ G1, G2, G3, G4, G5 }),
      inject: [
        G1PayloadBuilder,
        G2PayloadBuilder,
        G3PayloadBuilder,
        G4PayloadBuilder,
        G5PayloadBuilder,
      ],
    },
    ApprovalPayloadRegistry,
    {
      // Registered rather than left to `ApprovalSupport`'s default, so a test
      // can replace it with `overrideProvider`. Twelve hours from *which*
      // moment is the only interesting thing about the deadline, and a clock
      // that cannot be chosen cannot be asserted on.
      provide: APPROVAL_CLOCK,
      useValue: (): Date => new Date(),
    },
    ApprovalSupport,
    ApprovalService,
    ApprovalGateService,
    { provide: APPROVAL_GATE, useExisting: ApprovalGateService },
    ApprovalToolsService,
    ActiveUserGuard,
  ],
  exports: [ApprovalService, ApprovalGateService, ApprovalToolsService, APPROVAL_GATE],
})
export class ApprovalModule {}
