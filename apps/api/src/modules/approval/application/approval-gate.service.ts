import { Injectable, Logger } from '@nestjs/common';
import {
  ApprovalPayloadSchema,
  GATE_BY_EXTERNAL_TOOL,
  type ApprovalGate,
  type G3ApprovalPayload,
  type G4ApprovalPayload,
  type G5ApprovalPayload,
  type ToolName,
} from '@dapurjaga/shared';
import { z } from 'zod';

import { PeriodLockedError } from '../../../common/period/period-lock.js';
import { hashPayload, hashesMatch } from '../../../common/hashing/payload-hash.js';
import type { ToolContext } from '../../tools/domain/context.js';
import { ToolError, type ToolErrorCode } from '../../tools/domain/errors.js';
import { toolFailure, type ApprovalGatePort, type ToolOutcome } from '../../tools/tool-registry.js';
import { ApprovalError, isApprovalError } from '../domain/errors.js';
import { needsExpiry } from '../domain/expiry.js';
import {
  ApprovalRepository,
  type ApprovalRow,
  type ApprovalTx,
} from '../infrastructure/approval.repository.js';

import { ApprovalService } from './approval.service.js';
import { ApprovalSupport } from './approval-support.js';

/**
 * The executor's gate: no external action without a valid approval
 * (ARCHITECTURE.md §1.2, BACKEND.md §5 step 3).
 *
 * This is the control the whole system is judged on, so the checks are written
 * out one per paragraph rather than folded into a single predicate:
 *
 *  1. An `approvalId` was given and names an approval of this kitchen's run.
 *  2. The gate on it matches the tool being called — a G1 approval does not
 *     authorise a payment, however valid it is.
 *  3. It is `APPROVED`, not pending, not already spent, not past twelve hours.
 *  4. **The payload rebuilt from the database right now hashes to the same
 *     value the approver signed.** This is the one that catches a price edited
 *     after approval, and it is why the payload builders are pure functions of
 *     the database rather than of anything cached.
 *  5. The handler runs inside one transaction with the `CONSUMED` update, so
 *     "used exactly once" survives two executions racing.
 *
 * Every refusal comes back to the model as a structured observation and never
 * as a thrown error (AI_AGENT.md §7), and every refusal writes
 * `APPROVAL_GATE_REJECTED` with its code — an agent that tried to act without a
 * gate must leave a trace, not just a log line.
 */

/**
 * The one argument the gate reads for itself.
 *
 * `looseObject` because the rest of an external tool's arguments belong to that
 * tool's own schema, which the handler validates. The gate validates only what
 * the gate is about.
 */
const GateArgsSchema = z.looseObject({
  approvalId: z.string().trim().min(1),
});

@Injectable()
export class ApprovalGateService implements ApprovalGatePort {
  private readonly logger = new Logger(ApprovalGateService.name);

  public constructor(
    private readonly approvals: ApprovalRepository,
    private readonly service: ApprovalService,
    private readonly support: ApprovalSupport,
  ) {}

  public async runGated(request: {
    toolName: ToolName;
    rawArgs: unknown;
    ctx: ToolContext;
    handler: (ctx: ToolContext) => Promise<ToolOutcome>;
  }): Promise<ToolOutcome> {
    try {
      const approval = await this.authorize(request);
      return await this.spendAndRun(approval, request);
    } catch (thrown) {
      // Found while rebuilding what was signed: the gate's own refusal.
      const error =
        thrown instanceof PeriodLockedError
          ? new ApprovalError('PERIOD_LOCKED', thrown.message)
          : thrown;
      if (isApprovalError(error)) {
        await this.recordRejection(request, error);
        return toolFailure(request.toolName, new ToolError(toToolErrorCode(error), error.message));
      }
      if (error instanceof ToolError) {
        // The handler's own refusal, re-raised inside the transaction so the
        // consume rolled back with it. It is the tool's answer, not the gate's,
        // so it is handed back as it was and no gate rejection is recorded.
        return toolFailure(request.toolName, error);
      }
      throw error;
    }
  }

  // ---------------------------------------------------------- the checks

  /** Checks 1 to 4. Throws an `ApprovalError` naming exactly which failed. */
  private async authorize(request: {
    toolName: ToolName;
    rawArgs: unknown;
    ctx: ToolContext;
  }): Promise<ApprovalRow> {
    const parsed = GateArgsSchema.safeParse(request.rawArgs ?? {});
    if (!parsed.success) {
      throw new ApprovalError(
        'APPROVAL_REQUIRED',
        `Tool ${request.toolName} butuh approvalId dari request_approval yang sudah disetujui.`,
        { tool: request.toolName },
      );
    }

    const approval = await this.approvals.findById(parsed.data.approvalId);
    // A missing approval and one belonging to another kitchen are one answer,
    // for the same reason the HTTP reads give one 404: the gate must not tell a
    // caller which ids exist (SECURITY.md §2).
    if (approval?.sppgId !== request.ctx.sppgId) {
      throw new ApprovalError(
        'APPROVAL_REQUIRED',
        `Approval ${parsed.data.approvalId} tidak ada untuk dapur ini.`,
        { tool: request.toolName },
      );
    }

    this.assertRunMatches(approval, request);
    this.assertGateMatches(approval, request.toolName);
    await this.assertUsable(approval);

    return approval;
  }

  /**
   * The approval must belong to the run that is calling (decision 8).
   *
   * Without this, a second run in the same kitchen could present the first
   * run's approved `approvalId` and send its purchase orders: the payload
   * rebuild is scoped by the *approval's* run, so the hash would match and
   * every other check would pass. An approval authorises one action in one run,
   * and this is where that is said.
   *
   * Answered as `APPROVAL_REQUIRED`, like a missing approval, for the same
   * reason: nothing here should tell a caller which ids exist.
   */
  private assertRunMatches(
    approval: ApprovalRow,
    request: { toolName: ToolName; ctx: ToolContext },
  ): void {
    if (request.ctx.runId === null || approval.runId !== request.ctx.runId) {
      throw new ApprovalError(
        'APPROVAL_REQUIRED',
        `Approval ${approval.id} bukan milik run yang memanggil ${request.toolName}.`,
        { tool: request.toolName },
      );
    }
  }

  /**
   * The gate must be the one this tool belongs to (BACKEND.md §5.3).
   *
   * Checked before the status, so an approved G1 used to schedule a payment is
   * refused as `APPROVAL_REQUIRED` rather than looking momentarily valid.
   */
  private assertGateMatches(approval: ApprovalRow, toolName: ToolName): void {
    const expected: ApprovalGate | undefined = GATE_BY_EXTERNAL_TOOL[toolName];
    if (expected === undefined || approval.gate !== expected) {
      throw new ApprovalError(
        'APPROVAL_REQUIRED',
        `Approval ${approval.gate} tidak mengizinkan ${toolName}.`,
        { tool: toolName, gate: approval.gate },
      );
    }
  }

  /**
   * Status and deadline, with the deadline checked the lazy way (decision 7).
   *
   * The expiry write happens here too, not only on the HTTP reads: an approval
   * that goes stale while nobody looks at the card must still be `EXPIRED` in
   * the trail when the agent comes back for it twelve hours later.
   */
  private async assertUsable(approval: ApprovalRow): Promise<void> {
    if (needsExpiry(approval, this.support.clock())) {
      await this.service.expireIfDue(approval);
      throw new ApprovalError('APPROVAL_EXPIRED', 'Approval ini sudah lewat 12 jam.', {
        approvalId: approval.id,
      });
    }
    if (approval.status === 'CONSUMED') {
      throw new ApprovalError(
        'APPROVAL_CONSUMED',
        'Approval ini sudah dipakai. Satu persetujuan mengizinkan satu aksi.',
        { approvalId: approval.id },
      );
    }
    if (approval.status !== 'APPROVED') {
      throw new ApprovalError(
        'APPROVAL_REQUIRED',
        `Approval ini berstatus ${approval.status}, belum disetujui.`,
        { approvalId: approval.id, status: approval.status },
      );
    }
  }

  /**
   * The content check (ADR-003), and the reason this gate is worth having.
   *
   * The payload is rebuilt by the same builder that made it, from the database
   * as the consuming transaction sees it, and hashed again. One edited quantity, one changed price,
   * one draft deleted or added, and the hashes differ. Nothing is compared
   * field by field: the hash is the comparison, which is what makes it
   * impossible to forget a field.
   */
  private async assertPayloadUnchanged(approval: ApprovalRow, tx: ApprovalTx): Promise<void> {
    const run = await this.approvals.findRun(approval.runId);
    if (run === null) {
      throw new ApprovalError('APPROVAL_REQUIRED', 'Run approval ini sudah tidak ada.', {
        approvalId: approval.id,
      });
    }

    const built = await this.support.payloads.build(approval.gate, {
      run,
      // From the payload that was signed, not from `agentReason` on the row.
      // The rebuild's whole job is to reproduce the bytes the approver signed;
      // reading a second column would let the two diverge, and a G2 whose
      // reason changed would then fail its own hash check with no explanation
      // (T-42).
      reason: readStoredReason(approval.payload),
      checkedSeq: readStoredCheckedSeq(approval.payload),
      targetIds: readTargetIds(approval.payload),
      signed: readSigned(approval.payload),
      // Read through the consuming transaction, so the rows hashed here are the
      // rows the handler is about to act on rather than whatever they were one
      // round trip ago.
      tx,
    });

    if (!hashesMatch(hashPayload(built.payload), approval.payloadHash)) {
      throw new ApprovalError(
        'APPROVAL_HASH_MISMATCH',
        'Isi berubah setelah disetujui, jadi aksi ini ditolak. Minta persetujuan ulang.',
        { approvalId: approval.id },
      );
    }
  }

  // ------------------------------------------------------- spend and run

  /**
   * Check 5: one transaction for the consume and the handler (decision 8).
   *
   * The consume goes first. Two executions arriving with the same `approvalId`
   * both run `UPDATE … WHERE status = 'APPROVED' AND consumedAt IS NULL`; one
   * changes a row, one changes none, and the one that changed none throws
   * before its handler ever runs. Doing the handler first and the consume after
   * would send two sets of purchase orders and then argue about it.
   */
  private async spendAndRun(
    approval: ApprovalRow,
    request: {
      toolName: ToolName;
      ctx: ToolContext;
      handler: (ctx: ToolContext) => Promise<ToolOutcome>;
    },
  ): Promise<ToolOutcome> {
    const consumedAt = this.support.clock();

    return this.approvals.inTransaction(async (tx: ApprovalTx) => {
      const spent = await this.approvals.consume(tx, {
        approvalId: approval.id,
        toolName: request.toolName,
        consumedAt,
      });
      if (!spent) {
        throw new ApprovalError('APPROVAL_CONSUMED', 'Approval ini baru saja dipakai aksi lain.', {
          approvalId: approval.id,
        });
      }

      // The content check, inside the transaction and before the handler.
      // Outside it, a draft could change between "the hash still matches" and
      // "the purchase orders went out", which is precisely the window this
      // check exists to close.
      await this.assertPayloadUnchanged(approval, tx);

      const outcome = await request.handler({ ...request.ctx, tx });
      if (!outcome.ok) {
        // The handler refused. Rolling the consume back with it is right: the
        // action did not happen, so the approval has not been spent, and a
        // retry after the agent fixes its arguments must still be allowed.
        throw new ToolError(outcome.error.code, outcome.error.message, outcome.error.details);
      }

      await this.approvals.recordAudit(tx, {
        sppgId: approval.sppgId,
        occurredAt: consumedAt,
        actorType: 'AGENT',
        actorId: null,
        actorRole: null,
        action: 'APPROVAL_CONSUMED',
        entityType: 'Approval',
        entityId: approval.id,
        runId: approval.runId,
        stepId: null,
        beforeHash: null,
        afterHash: approval.payloadHash,
        data: { gate: approval.gate, tool: request.toolName, payloadHash: approval.payloadHash },
      });

      this.logger.log(
        `Approval ${approval.id} (${approval.gate}) dipakai oleh ${request.toolName}.`,
      );
      return outcome;
    });
  }

  /**
   * Records that a gated action was refused (decision 10).
   *
   * In its own transaction, because the refusal happened outside any write
   * there was to join — and because the one thing worse than a refused action
   * is a refused action nobody can find afterwards. Written with the code, so
   * the trail says *why* and not merely that something was blocked.
   */
  private async recordRejection(
    request: { toolName: ToolName; ctx: ToolContext },
    error: ApprovalError,
  ): Promise<void> {
    await this.approvals.recordAuditAlone({
      sppgId: request.ctx.sppgId,
      occurredAt: this.support.clock(),
      actorType: 'AGENT',
      actorId: null,
      actorRole: null,
      action: 'APPROVAL_GATE_REJECTED',
      entityType: 'AgentRun',
      entityId: request.ctx.runId ?? 'TIDAK_ADA',
      runId: request.ctx.runId,
      stepId: null,
      beforeHash: null,
      afterHash: null,
      data: {
        tool: request.toolName,
        errorCode: error.code,
        ...(error.details ?? {}),
      },
    });
    this.logger.warn(`Gerbang menolak ${request.toolName}: ${error.code}.`);
  }
}

/** The whole payload, for the gates whose rebuild is scoped by what was signed. */
function readSigned(
  payload: unknown,
): G3ApprovalPayload | G4ApprovalPayload | G5ApprovalPayload | undefined {
  const signed = ApprovalPayloadSchema.safeParse(payload).data;
  return signed === undefined || signed.gate === 'G1' || signed.gate === 'G2' ? undefined : signed;
}

/**
 * The targets the approved payload named, so the rebuild asks the same question.
 *
 * Read off the stored payload rather than off the tool's arguments: if the
 * rebuild were scoped by what the model sends at execution time, a model could
 * narrow it to a subset whose hash happened to match nothing — or widen it and
 * have the mismatch blamed on the drafts. The approval's own scope is fixed
 * when it is created, and this is it.
 */
function readTargetIds(payload: unknown): readonly string[] | undefined {
  const parsed = z
    .looseObject({ orders: z.array(z.looseObject({ poDraftId: z.string() })) })
    .safeParse(payload);
  return parsed.success ? parsed.data.orders.map((order) => order.poDraftId) : undefined;
}

/**
 * The reason a G2 payload carried when it was signed.
 *
 * Read off the payload rather than the row because the payload is what the hash
 * covers. Only G2 has one; every other gate's builder ignores it.
 */
function readStoredReason(payload: unknown): string | undefined {
  const parsed = z
    .looseObject({ exceptions: z.array(z.looseObject({ requestedReason: z.string() })).min(1) })
    .safeParse(payload);
  return parsed.success ? parsed.data.exceptions[0]?.requestedReason : undefined;
}

/**
 * The audit seq of the check a G2 payload quotes.
 *
 * Only G2 has one. Read off the payload for the same reason as its reason: the
 * payload is what the hash covers, so the rebuild must reproduce the check it
 * names rather than the newest one the run happens to have.
 */
function readStoredCheckedSeq(payload: unknown): number | undefined {
  const parsed = z.looseObject({ checkedSeq: z.int().nonnegative() }).safeParse(payload);
  return parsed.success ? parsed.data.checkedSeq : undefined;
}

/** The gate's refusals, as codes the model's observation can carry. */
function toToolErrorCode(error: ApprovalError): ToolErrorCode {
  switch (error.code) {
    case 'APPROVAL_EXPIRED':
      return 'APPROVAL_EXPIRED';
    case 'APPROVAL_CONSUMED':
      return 'APPROVAL_CONSUMED';
    case 'APPROVAL_HASH_MISMATCH':
      return 'APPROVAL_HASH_MISMATCH';
    case 'BANK_ACCOUNT_CHANGED':
      return 'BANK_ACCOUNT_CHANGED';
    case 'PERIOD_LOCKED':
      return 'PERIOD_LOCKED';
    default:
      return 'APPROVAL_REQUIRED';
  }
}
