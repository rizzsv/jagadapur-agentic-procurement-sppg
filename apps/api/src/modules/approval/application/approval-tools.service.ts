import { Injectable } from '@nestjs/common';
import { requestApprovalTool, type AgentPhase } from '@dapurjaga/shared';

import { ToolError, type ToolErrorCode } from '../../tools/domain/errors.js';
import { defineTool, type ToolRegistryEntry } from '../../tools/tool-registry.js';
import { isApprovalError } from '../domain/errors.js';

import { ApprovalService } from './approval.service.js';

/**
 * `request_approval` as a registry entry (T-38, AI_AGENT.md §3 tool 12).
 *
 * Its own registry source rather than a fourth collaborator on
 * `ReadToolsService`, for the reason `ComplianceService` carries its own: the
 * handler needs the approval service, and a constructor nobody can read is the
 * cost of pretending otherwise.
 *
 * Class `internal`, and **not** gated. The tool that opens a gate obviously
 * cannot require one; what keeps it honest instead is that it writes nothing
 * outside this system — it creates a row and stops the run — and that the
 * payload it stores comes from the database rather than from its arguments
 * (decision 3).
 *
 * Declared in **every** phase (AI_AGENT.md §3): a gate can be needed while
 * sourcing, while settling and while closing, and a phase list would be a list
 * somebody has to remember to extend when G3 and G5 arrive.
 */
const EVERY_PHASE: readonly AgentPhase[] = ['PLAN', 'SOURCE', 'EXECUTE', 'SETTLE', 'CLOSE'];

/**
 * The refusals this tool can produce, as codes the model can read.
 *
 * Only the codes `request_approval` can reach are mapped; anything else is a bug
 * in this layer rather than something the model did, and `INVALID_ARGUMENTS` is
 * the honest fallback for an argument the server could not act on.
 */
const TOOL_ERROR_BY_APPROVAL_CODE: Readonly<Record<string, ToolErrorCode>> = {
  RULE_NOT_EXCEPTABLE: 'RULE_NOT_EXCEPTABLE',
  COMPLIANCE_REQUIRED: 'COMPLIANCE_REQUIRED',
  APPROVAL_TARGET_EMPTY: 'APPROVAL_TARGET_EMPTY',
  APPROVAL_GATE_UNSUPPORTED: 'APPROVAL_GATE_UNSUPPORTED',
  APPROVAL_RUN_REQUIRED: 'APPROVAL_RUN_REQUIRED',
  BANK_ACCOUNT_CHANGED: 'BANK_ACCOUNT_CHANGED',
};

function toToolErrorCode(code: string): ToolErrorCode {
  return TOOL_ERROR_BY_APPROVAL_CODE[code] ?? 'INVALID_ARGUMENTS';
}

@Injectable()
export class ApprovalToolsService {
  public constructor(private readonly approvals: ApprovalService) {}

  public getRegistry(): readonly ToolRegistryEntry[] {
    return [
      defineTool({
        tool: requestApprovalTool,
        toolClass: 'internal',
        phases: EVERY_PHASE,
        handler: async (args, ctx) => {
          try {
            return await this.approvals.request(args, ctx);
          } catch (error) {
            // Translated, not propagated. A refusal here is something the model
            // is expected to read and act on — "run check_compliance first" is
            // literally its next step — and an exception would end the run
            // instead (AI_AGENT.md §7).
            if (isApprovalError(error)) {
              throw new ToolError(toToolErrorCode(error.code), error.message, error.details);
            }
            throw error;
          }
        },
      }),
    ];
  }
}
