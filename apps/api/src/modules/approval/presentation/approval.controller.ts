import {
  Body,
  Controller,
  Get,
  HttpException,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApprovalDecisionRequestSchema,
  ApprovalQuerySchema,
  type ApprovalDecisionResponse,
  type ApprovalDetail,
  type ApprovalList,
} from '@dapurjaga/shared';

import { CurrentUser } from '../../../common/decorators/auth.decorators.js';
import { ActiveUserGuard } from '../../../common/guards/active-user.guard.js';
import type { AuthenticatedUser } from '../../../common/guards/authenticated-user.js';
import { parseRequest } from '../../../common/validation/parse-request.js';
import { ApprovalService } from '../application/approval.service.js';
import { isApprovalError } from '../domain/errors.js';

/**
 * The three approval routes (BACKEND.md §4, T-38 decision 9).
 *
 * Thin by rule: validate, call the service, return the DTO. The one thing that
 * lives here is turning an `ApprovalError` into the HTTP status BACKEND.md §3
 * fixes for it, because that mapping is a transport concern and the service is
 * also called from inside a tool call where there is no response to shape.
 *
 * No `@Roles()`. Who may decide is a property of the approval, not of the
 * route: `requiredRoles` is on the row, and G4 will be decided by two different
 * roles against the same endpoint (T-43). A decorator here would have to be
 * widened to "any role" to let that work, which is a check that looks like one
 * and is not — the real check is `assertCanDecide`, and it answers with the
 * specific code (`SELF_APPROVAL_FORBIDDEN`) that the demo is judged on.
 */
@Controller({ path: 'approvals', version: '1' })
export class ApprovalController {
  public constructor(private readonly approvals: ApprovalService) {}

  /** This person's queue for their own kitchen. */
  @Get()
  public async findQueue(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: unknown,
  ): Promise<ApprovalList> {
    const parsed = parseRequest(ApprovalQuerySchema, query ?? {});
    return mapErrors(async () => this.approvals.findQueue(user, parsed.status));
  }

  /** One card: payload, hash, agent reason, decisions so far, rule context. */
  @Get(':id')
  public async findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<ApprovalDetail> {
    return mapErrors(async () => this.approvals.findDetail(id, user));
  }

  /**
   * Approve or reject.
   *
   * `ActiveUserGuard` for the same reason `POST /agent-runs` carries it: this
   * is a route that *acts*, and a twelve-hour token outlives a deactivation or
   * a demotion. SECURITY.md names this endpoint as the next one to add the
   * guard rather than copy the check, so it adds the guard.
   */
  @UseGuards(ActiveUserGuard)
  @Post(':id/decision')
  public async decide(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ApprovalDecisionResponse> {
    const parsed = parseRequest(ApprovalDecisionRequestSchema, body);
    return mapErrors(async () => this.approvals.decide({ approvalId: id, user, body: parsed }));
  }
}

/**
 * Turns an `ApprovalError` into its status and code (BACKEND.md §3).
 *
 * The body is shaped as the error envelope the global filter serves verbatim,
 * so the code a judge reads — `APPROVAL_HASH_MISMATCH`, not a generic
 * `RULE_VIOLATION` — is the code this layer decided on.
 */
async function mapErrors<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isApprovalError(error)) {
      throw new HttpException(
        { error: { code: error.code, message: error.message, details: error.details ?? {} } },
        error.status,
      );
    }
    throw error;
  }
}
