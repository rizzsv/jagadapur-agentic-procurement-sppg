import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Sse,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { map, type Observable } from 'rxjs';
import {
  StartAgentRunRequestSchema,
  type AgentRunDetail,
  type AgentStepList,
  type AuditEventList,
  type StartAgentRunResponse,
} from '@dapurjaga/shared';

import { CurrentUser, Roles } from '../../../common/decorators/auth.decorators.js';
import { ActiveUserGuard } from '../../../common/guards/active-user.guard.js';
import type { AuthenticatedUser } from '../../../common/guards/authenticated-user.js';
import { parseRequest } from '../../../common/validation/parse-request.js';
import { AgentHistoryReader } from '../application/agent-history.reader.js';
import { AgentResumeService } from '../application/agent-resume.service.js';
import { AgentRunService } from '../application/agent-run.service.js';

import { RunStartRateInterceptor } from './run-start-rate.interceptor.js';

/**
 * The run's five routes (BACKEND.md §4).
 *
 * Thin by rule: validate, call the service, return the DTO. The one decision
 * that lives here is the shape of the SSE frame, because that is a transport
 * concern — the event objects themselves come from `packages/shared` so the
 * panel (T-35) reads the same contract this writes.
 *
 * Reading is open to all three roles; only starting a run names one. A Mitra
 * may watch the stream and read the trail, because a trail that describes
 * people who cannot read it is not a control over anything.
 */

/** What Nest's `@Sse` serialises: `event:` and `data:` on the wire. */
interface SseFrame {
  type: string;
  data: string;
}

@Controller({ path: 'agent-runs', version: '1' })
export class AgentRunController {
  public constructor(
    private readonly runs: AgentRunService,
    private readonly history: AgentHistoryReader,
    private readonly resume: AgentResumeService,
  ) {}

  /**
   * Starts a run and answers at once with its id.
   *
   * 201 with a `runId` rather than the finished run: the work takes minutes,
   * and the client follows it on the stream below.
   */
  @Roles('PENGAWAS_KEUANGAN')
  // Re-reads the user before acting. The role check above reads the token, and
  // a token outlives a deactivation by up to twelve hours; on the one route
  // that sets the agent loose, that window is not worth keeping (SECURITY.md).
  @UseGuards(ActiveUserGuard)
  @UseInterceptors(RunStartRateInterceptor)
  @Post()
  public async start(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: unknown,
  ): Promise<StartAgentRunResponse> {
    return this.runs.start(parseRequest(StartAgentRunRequestSchema, body), user);
  }

  @Get(':id')
  public async findOne(@Param('id') id: string): Promise<AgentRunDetail> {
    return this.runs.findOne(id);
  }

  /**
   * Every step of the run, in order, for replay (T-34).
   *
   * Separate from the route above rather than fattening it: a panel wants the
   * run's status and plan on first paint, and the arguments and answer of every
   * turn is a heavier question with a different reader.
   */
  @Get(':id/steps')
  public async findSteps(@Param('id') id: string): Promise<AgentStepList> {
    return this.history.findSteps(id);
  }

  /** The run's audit events, in chain order, its tools' writes included. */
  @Get(':id/audit')
  public async findAudit(@Param('id') id: string): Promise<AuditEventList> {
    return this.history.findAudit(id);
  }

  /**
   * The run as it happens.
   *
   * The stream replays what has already occurred before following along, so a
   * panel that connects a second after `POST` still sees `plan.created` first
   * (`AgentEventBus`). That ordering is the contract the panel is built on.
   *
   * Opening the stream is also what carries a `RESUMABLE` run on (T-38): the
   * decision that released it arrived through `POST /approvals/:id/decision`,
   * which must answer the approver immediately rather than sit through a minute
   * of model turns. `ensureResumed` returns at once and does nothing at all for
   * a run that is not waiting, so every other stream open is unaffected.
   */
  @Sse(':id/stream')
  public stream(@Param('id') id: string): Observable<SseFrame> {
    this.resume.ensureResumed(id);
    return this.runs
      .stream(id)
      .pipe(map((event) => ({ type: event.event, data: JSON.stringify(event) })));
  }
}
