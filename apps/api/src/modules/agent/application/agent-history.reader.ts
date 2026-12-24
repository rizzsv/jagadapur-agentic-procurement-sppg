import { Injectable, NotFoundException } from '@nestjs/common';
import {
  AgentStepListSchema,
  AuditEventListSchema,
  type AgentStepDetail,
  type AgentStepList,
  type AuditEventList,
  type ToolName,
} from '@dapurjaga/shared';

import { AuditService } from '../../audit/application/audit.service.js';
import { AgentRunRepository, type AgentStepRow } from '../infrastructure/agent-run.repository.js';

import { describeStep } from './agent-run.service.js';

/**
 * Reading a finished run: its steps and its audit events (T-34 decision 9).
 *
 * Its own class rather than two more methods on `AgentRunService`, because
 * that service's job is to *start* a run and follow it live, and these two
 * routes answer a different question — what happened, afterwards, in enough
 * detail to replay it. They are also what the audit page (T-52) and the step
 * panel (T-35) are built on, so they have one owner between them.
 *
 * Both routes 404 on an unknown run rather than returning an empty list. An
 * empty array would read as "this run did nothing", which is a different and
 * much more alarming answer than "there is no such run".
 */
@Injectable()
export class AgentHistoryReader {
  public constructor(
    private readonly runs: AgentRunRepository,
    private readonly audit: AuditService,
  ) {}

  public async findSteps(runId: string): Promise<AgentStepList> {
    await this.requireRun(runId);
    const rows = await this.runs.findSteps(runId);
    return AgentStepListSchema.parse({ runId, steps: rows.map((row) => toStepDetail(row)) });
  }

  /** The run's events, the domain writes its tools made included. */
  public async findAudit(runId: string): Promise<AuditEventList> {
    await this.requireRun(runId);
    return AuditEventListSchema.parse({ runId, events: await this.audit.findByRun(runId) });
  }

  private async requireRun(runId: string): Promise<void> {
    if (!(await this.runs.exists(runId))) {
      throw new NotFoundException({
        error: { code: 'AGENT_RUN_NOT_FOUND', message: `Run ${runId} tidak ada`, details: {} },
      });
    }
  }
}

/** One step as the replay endpoint serves it: everything but Gemini's content. */
function toStepDetail(row: AgentStepRow): AgentStepDetail {
  return {
    sequence: row.sequence,
    type: row.type as AgentStepDetail['type'],
    toolName: (row.toolName as ToolName | null) ?? null,
    args: row.args,
    result: row.result,
    ok: !row.isError,
    errorCode: row.errorCode,
    errorMessage: row.errorMessage,
    model: row.model,
    promptTokens: row.promptTokens,
    responseTokens: row.responseTokens,
    thoughtTokens: row.thoughtTokens,
    modelDurationMs: row.modelDurationMs,
    quotaWaitMs: row.quotaWaitMs,
    startedAt: row.startedAt?.toISOString() ?? null,
    durationMs: row.durationMs,
    at: row.createdAt.toISOString(),
    summary: describeStep(row),
  };
}
