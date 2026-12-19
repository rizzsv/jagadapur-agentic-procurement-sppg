import { Body, Controller, Get, Param, Post, Sse } from '@nestjs/common';
import { map, type Observable } from 'rxjs';
import {
  StartAgentRunRequestSchema,
  type AgentRunDetail,
  type StartAgentRunResponse,
} from '@dapurjaga/shared';

import { parseRequest } from '../../../common/validation/parse-request.js';
import { AgentRunService } from '../application/agent-run.service.js';

/**
 * The run's three routes (BACKEND.md §4).
 *
 * Thin by rule: validate, call the service, return the DTO. The one decision
 * that lives here is the shape of the SSE frame, because that is a transport
 * concern — the event objects themselves come from `packages/shared` so the
 * panel (T-35) reads the same contract this writes.
 *
 * No role guard yet: authentication arrives with its own task, and a guard that
 * accepted everybody would be worse than an absent one, because it would read
 * as a control that exists. Recorded as an assumption in the PR.
 */

/** What Nest's `@Sse` serialises: `event:` and `data:` on the wire. */
interface SseFrame {
  type: string;
  data: string;
}

@Controller({ path: 'agent-runs', version: '1' })
export class AgentRunController {
  public constructor(private readonly runs: AgentRunService) {}

  /**
   * Starts a run and answers at once with its id.
   *
   * 201 with a `runId` rather than the finished run: the work takes minutes,
   * and the client follows it on the stream below.
   */
  @Post()
  public async start(@Body() body: unknown): Promise<StartAgentRunResponse> {
    return this.runs.start(parseRequest(StartAgentRunRequestSchema, body));
  }

  @Get(':id')
  public async findOne(@Param('id') id: string): Promise<AgentRunDetail> {
    return this.runs.findOne(id);
  }

  /**
   * The run as it happens.
   *
   * The stream replays what has already occurred before following along, so a
   * panel that connects a second after `POST` still sees `plan.created` first
   * (`AgentEventBus`). That ordering is the contract the panel is built on.
   */
  @Sse(':id/stream')
  public stream(@Param('id') id: string): Observable<SseFrame> {
    return this.runs
      .stream(id)
      .pipe(map((event) => ({ type: event.event, data: JSON.stringify(event) })));
  }
}
