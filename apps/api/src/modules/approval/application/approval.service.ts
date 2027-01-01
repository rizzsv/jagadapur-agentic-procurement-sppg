import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  ApprovalDetailSchema,
  ApprovalListSchema,
  ApprovalDecisionResponseSchema,
  ApprovalPayloadSchema,
  G4ApprovalPayloadSchema,
  requiredRolesFor,
  type ApprovalGate,
  type ApprovalDecisionRequest,
  type ApprovalDecisionResponse,
  type ApprovalDetail,
  type ApprovalList,
  type ApprovalPayload,
  type ApprovalStatus,
  type ApprovalSummaryView,
  type ApprovalViewPayload,
  type RequestApprovalArgs,
  type RequestApprovalResult,
} from '@dapurjaga/shared';

import { hashPayload, hashesMatch } from '../../../common/hashing/payload-hash.js';
import type { AuthenticatedUser } from '../../../common/guards/authenticated-user.js';
import type { ToolContext } from '../../tools/domain/context.js';
import { assertCanDecide, awaitingRoles, resolveApprovalStatus } from '../domain/decision-rules.js';
import { ApprovalError, isApprovalError } from '../domain/errors.js';
import { approvalExpiresAt, needsExpiry } from '../domain/expiry.js';
import { judgeAccount } from '../domain/supplier-account.js';
import {
  ApprovalRepository,
  type ApprovalRow,
  type ApprovalRunRow,
} from '../infrastructure/approval.repository.js';
import { ApprovalSourceRepository } from '../infrastructure/approval-source.repository.js';

import { ApprovalSupport } from './approval-support.js';
import type { PayloadBuildRequest, PayloadBuildResult } from './payload-builder.js';

/**
 * The approval gate (T-38, BACKEND.md §6).
 *
 * Four things happen here and nowhere else: an approval is created with its
 * hash, a decision is checked against maker-checker and the hash, the twelve
 * hours are enforced, and the run is paused and released. The executor's own
 * gate (`ApprovalGateService`) is the fifth, and it is separate because it runs
 * inside a tool call rather than inside a request.
 *
 * **Expiry is lazy and there is no cron** (decision 7). Every path that reads,
 * decides or spends an approval checks the deadline first, and the first read
 * past it is what writes `EXPIRED`, expires the waiting run, and records the
 * event. A sweeper would be a second place the rule lives — and on Cloud Run's
 * request-based CPU it would not reliably run at all (ADR-004).
 */

@Injectable()
export class ApprovalService {
  private readonly logger = new Logger(ApprovalService.name);

  public constructor(
    private readonly approvals: ApprovalRepository,
    private readonly source: ApprovalSourceRepository,
    private readonly support: ApprovalSupport,
  ) {}

  // ------------------------------------------------------------- asking

  /**
   * What `request_approval` does (decision 5).
   *
   * The payload is built from the database, never from the model's arguments:
   * the model names a gate, some ids and a reason, and the server decides what
   * those ids actually amount to. An approval whose content came from the model
   * would be an approval for whatever the model chose to describe.
   */
  public async request(
    args: RequestApprovalArgs,
    ctx: ToolContext,
  ): Promise<RequestApprovalResult> {
    const run = await this.requireRun(ctx.runId);
    if (
      run.sppgId !== ctx.sppgId ||
      run.periodId !== ctx.periodId ||
      run.ruleConfigVersion !== ctx.ruleConfigVersion
    )
      throw new ApprovalError('COMPLIANCE_REQUIRED', 'Konteks pemeriksaan berbeda dari run.');
    const built = await this.buildOrRecordHold(
      { sppgId: run.sppgId, runId: run.id, user: null },
      args.gate,
      {
        run,
        // G2 puts this inside the payload, because the reason is half of what the
        // human signs: an approval whose reason lived only on the row could be
        // reworded afterwards without breaking the hash (T-42).
        reason: args.reason,
        targetIds: args.targetIds,
        asOf: ctx.asOf,
        // No transaction to join: the approval row is written afterwards, and
        // reading the drafts inside that write would say nothing more than
        // reading them here does.
        tx: undefined,
      },
    );

    // G1 may not be asked for before the rules have been run over these drafts
    // (AI_AGENT.md §3: "Wajib dipanggil sebelum request_approval"). Refused
    // rather than approved-with-an-unknown-verdict, because the card's whole
    // job is to tell a human what they are signing.
    if (
      args.gate === 'G1' &&
      built.compliance.verdict !== 'PASS' &&
      built.compliance.verdict !== 'PASS_WITH_WARNINGS'
    ) {
      throw new ApprovalError(
        'COMPLIANCE_REQUIRED',
        'Jalankan check_compliance fase SOURCE atas draf ini dulu, baru minta persetujuan G1.',
        { gate: args.gate, runId: run.id },
      );
    }

    const createdAt = this.support.clock();
    const payloadHash = hashPayload(built.payload);
    const requiredRoles = requiredRolesFor(args.gate);

    const approval = await this.approvals.create({
      sppgId: run.sppgId,
      runId: run.id,
      gate: args.gate,
      payload: built.payload,
      payloadHash,
      summary: built.summary,
      agentReason: args.reason,
      requiredRoles,
      // The run's requester, which is what makes self-approval detectable:
      // the person who set the agent going is the maker, whoever decides is
      // the checker, and they may not be the same person (SECURITY.md §1).
      createdById: run.createdById,
      createdAt,
      expiresAt: approvalExpiresAt(createdAt),
      auditData: {
        gate: args.gate,
        payloadHash,
        ...countPayload(built.payload),
        requiredRoles: [...requiredRoles],
        complianceVerdict: built.compliance.verdict,
        expiresAt: approvalExpiresAt(createdAt).toISOString(),
      },
    });

    return {
      approvalId: approval.id,
      gate: approval.gate,
      status: 'WAITING_APPROVAL',
      summary: approval.summary,
      payloadHash: approval.payloadHash,
      expiresAt: approval.expiresAt.toISOString(),
      requiredRoles: [...approval.requiredRoles],
      ...(built.outsideTexts === undefined || built.outsideTexts.length === 0
        ? {}
        : { outsideTexts: [...built.outsideTexts] }),
    };
  }

  // ------------------------------------------------------------ deciding

  /**
   * One person's decision (decision 6).
   *
   * The checks run in the order BACKEND.md §3 implies, and the order matters:
   * status, then who you are, then the hash. Answering the hash first would
   * tell somebody who may not decide this gate whether the content they are
   * holding is current.
   */
  public async decide(request: {
    approvalId: string;
    user: AuthenticatedUser;
    body: ApprovalDecisionRequest;
  }): Promise<ApprovalDecisionResponse> {
    const approval = await this.readFresh(request.approvalId, request.user.sppgId);
    const decider = { userId: request.user.userId, role: request.user.role };

    assertCanDecide({ approval, decider, existing: approval.decisions });

    if (
      !hashesMatch(request.body.payloadHash, approval.payloadHash) ||
      (approval.gate === 'G2' &&
        !hashesMatch(
          hashPayload(ApprovalPayloadSchema.parse(approval.payload)),
          approval.payloadHash,
        ))
    ) {
      throw new ApprovalError(
        'APPROVAL_HASH_MISMATCH',
        'Isi yang Anda lihat sudah berubah. Muat ulang kartu persetujuan dan periksa lagi.',
        { approvalId: approval.id },
      );
    }

    if (request.body.decision === 'APPROVE') {
      await this.assertPaymentUnchanged(approval, request.user);
    }

    const reason = request.body.reason ?? null;
    const decisions = [
      ...approval.decisions,
      { userId: decider.userId, role: decider.role, decision: request.body.decision },
    ];
    // Computed here only for the event the panel receives; the authoritative
    // resolution happens inside the repository's transaction, over the
    // decisions as they stand there (see `recordDecision`).
    const projectedStatus = resolveApprovalStatus({
      requiredRoles: approval.requiredRoles,
      decisions,
    });

    const decidedAt = this.support.clock();
    const updated = await this.approvals.recordDecision({
      approvalId: approval.id,
      sppgId: approval.sppgId,
      runId: approval.runId,
      userId: decider.userId,
      role: decider.role,
      decision: request.body.decision,
      reason,
      payloadHashSeen: request.body.payloadHash,
      decidedAt,
      requiredRoles: approval.requiredRoles,
      auditData: {
        gate: approval.gate,
        decision: request.body.decision,
        role: decider.role,
        payloadHashSeen: request.body.payloadHash,
        projectedStatus,
        // Length only, like the run's goal: a rejection reason is free text
        // written outside this system's vocabulary, and the trail renders what
        // it stores (DATA.md §1a). The sentence itself is on the decision row.
        reasonLength: reason?.length ?? 0,
      },
    });

    this.support.events.emit({
      event: 'approval.decided',
      runId: approval.runId,
      at: decidedAt.toISOString(),
      approvalId: approval.id,
      gate: approval.gate,
      decision: request.body.decision,
      decidedByRole: decider.role,
      status: updated.status,
      reason,
    });

    const runStatus = (await this.approvals.findRun(approval.runId))?.status ?? 'UNKNOWN';
    return ApprovalDecisionResponseSchema.parse({
      approvalId: updated.id,
      status: updated.status,
      decidedAt: updated.decidedAt?.toISOString() ?? null,
      awaitingRoles: awaitingRoles({
        requiredRoles: updated.requiredRoles,
        decisions: updated.decisions,
      }),
      runStatus,
    });
  }

  // ------------------------------------------------------------- reading

  /**
   * The queue of gates this person has to act on (decision 9).
   *
   * Anything past its deadline is expired on the way through rather than listed
   * and then refused: a queue is a list of work, and an entry that answers 410
   * the moment it is opened is not work.
   */
  public async findQueue(user: AuthenticatedUser, status: ApprovalStatus): Promise<ApprovalList> {
    const rows = await this.approvals.findQueue({
      sppgId: user.sppgId,
      role: user.role,
      status,
    });

    const live: ApprovalSummaryView[] = [];
    for (const row of rows) {
      const fresh = await this.expireIfDue(row);
      if (fresh.status === status) {
        live.push(toSummary(fresh));
      }
    }

    return ApprovalListSchema.parse({ data: live, nextCursor: null });
  }

  /** One approval in full, for the card (decision 9). */
  public async findDetail(approvalId: string, user: AuthenticatedUser): Promise<ApprovalDetail> {
    const approval = await this.readFresh(approvalId, user.sppgId);
    const payload = ApprovalPayloadSchema.parse(approval.payload);
    const compliance = await this.source.findLastComplianceCheck(approval.runId, 'SOURCE', {
      checkedSeq: payload.gate === 'G2' ? payload.checkedSeq : undefined,
    });

    return ApprovalDetailSchema.parse({
      ...toSummary(approval),
      agentReason: approval.agentReason,
      // Parsed on the way out, not trusted: the column is JSON, and a payload
      // that no longer matches its schema must fail here rather than reach a
      // card that renders half of it.
      payload: await this.toViewPayload(approval, payload),
      decisions: approval.decisions.map((decision) => ({
        ...decision,
        createdAt: decision.createdAt.toISOString(),
      })),
      context: {
        complianceVerdict: compliance.verdict,
        failedRuleCodes: compliance.failedRuleCodes,
        checkedAt: compliance.checkedAt?.toISOString() ?? null,
      },
      consumedAt: approval.consumedAt?.toISOString() ?? null,
      consumedByTool: approval.consumedByTool,
    });
  }

  // -------------------------------------------------------------- expiry

  /**
   * Reads one approval, enforcing the deadline, scoped to a kitchen.
   *
   * A missing row and another kitchen's row are the same 404: `sppgId` is in
   * the `where`, so nothing here can confirm to an outsider that an id exists
   * (SECURITY.md §2).
   */
  public async readFresh(approvalId: string, sppgId: string): Promise<ApprovalRow> {
    const row = await this.approvals.findForSppg(approvalId, sppgId);
    if (row === null) {
      throw new NotFoundException({
        error: {
          code: 'APPROVAL_NOT_FOUND',
          message: `Approval ${approvalId} tidak ada`,
          details: {},
        },
      });
    }
    const fresh = await this.expireIfDue(row);
    if (fresh.status === 'EXPIRED' && row.status !== 'EXPIRED') {
      throw new ApprovalError(
        'APPROVAL_EXPIRED',
        'Approval ini sudah lewat 12 jam dan tidak bisa dipakai lagi. Jalankan ulang agen.',
        { approvalId },
      );
    }
    return fresh;
  }

  /**
   * Expires the row if its twelve hours have run out, and says what it now is.
   *
   * Returns rather than throws, because two callers want different things from
   * the same fact: a list drops the entry, a single read answers 410. Deciding
   * that here would make one of them wrong.
   */
  public async expireIfDue(approval: ApprovalRow): Promise<ApprovalRow> {
    if (!needsExpiry(approval, this.support.clock())) {
      return approval;
    }

    await this.approvals.markExpired({
      approval: {
        id: approval.id,
        sppgId: approval.sppgId,
        runId: approval.runId,
        gate: approval.gate,
        payloadHash: approval.payloadHash,
      },
      occurredAt: this.support.clock(),
    });
    this.logger.log(`Approval ${approval.id} kedaluwarsa (${approval.gate}); run dihentikan.`);
    return { ...approval, status: 'EXPIRED' };
  }

  /**
   * The decision a paused run should be told about, if there is one.
   *
   * Exposed for `Orchestrator.resume`, which needs the gate and the rejection
   * reason and nothing else. The rejection reason comes off the decision rows
   * rather than off the approval: it belongs to the person who wrote it.
   */
  public async findResumeDecision(runId: string): Promise<{
    gate: string;
    approvalId: string;
    approved: boolean;
    reason: string | null;
    /** Times this gate has been refused in this run, this one included. */
    rejectionCount: number;
    /** What was signed, once the run has acted on it; null until then. */
    usedPayload: ApprovalPayload | null;
  } | null> {
    const approval = await this.approvals.findLatestDecidedForRun(runId);
    if (approval === null) {
      return null;
    }
    const rejection = approval.decisions.find((decision) => decision.decision === 'REJECT');
    return {
      gate: approval.gate,
      approvalId: approval.id,
      approved: approval.status !== 'REJECTED',
      reason: rejection?.reason ?? null,
      rejectionCount: await this.approvals.countRejected(runId, approval.gate),
      usedPayload:
        approval.status === 'CONSUMED' ? ApprovalPayloadSchema.parse(approval.payload) : null,
    };
  }

  /**
   * A second signature is only worth having on a payment that is still the one
   * the first person signed (T-43). A rejection is always allowed.
   */
  private async assertPaymentUnchanged(
    approval: ApprovalRow,
    user: AuthenticatedUser,
  ): Promise<void> {
    if (approval.gate !== 'G4') {
      return;
    }
    const built = await this.buildOrRecordHold(
      { sppgId: approval.sppgId, runId: approval.runId, user },
      'G4',
      {
        run: await this.requireRun(approval.runId),
        signed: G4ApprovalPayloadSchema.parse(approval.payload),
        targetIds: undefined,
        tx: undefined,
      },
    );
    if (!hashesMatch(hashPayload(built.payload), approval.payloadHash)) {
      throw new ApprovalError(
        'APPROVAL_HASH_MISMATCH',
        'Tagihan berubah setelah diajukan. Tolak permintaan ini dan ajukan yang baru.',
        { approvalId: approval.id },
      );
    }
  }

  /** Builds a payload, and puts a payment held for its account on the trail. */
  private async buildOrRecordHold(
    caller: { sppgId: string; runId: string; user: AuthenticatedUser | null },
    gate: ApprovalGate,
    request: PayloadBuildRequest,
  ): Promise<PayloadBuildResult> {
    try {
      return await this.support.payloads.build(gate, request);
    } catch (error) {
      if (isApprovalError(error) && error.code === 'BANK_ACCOUNT_CHANGED') {
        const { sppgId, runId, user } = caller;
        await this.approvals.recordAuditAlone({
          sppgId,
          occurredAt: this.support.clock(),
          actorType: user === null ? 'AGENT' : 'USER',
          actorId: user?.userId ?? null,
          actorRole: user?.role ?? null,
          action: 'PAYMENT_BLOCKED',
          entityType: 'AgentRun',
          entityId: runId,
          runId,
          stepId: null,
          beforeHash: null,
          afterHash: null,
          data: {
            reasonCode: error.code,
            stage: user === null ? 'REQUEST' : 'DECISION',
            ...error.details,
          },
        });
      }
      throw error;
    }
  }

  /** The payload a browser may have: no account hash, and what happened since. */
  private async toViewPayload(
    approval: ApprovalRow,
    payload: ApprovalPayload,
  ): Promise<ApprovalViewPayload> {
    if (payload.gate === 'G3') {
      return { ...payload, claim: await this.source.findClaimOutcome(approval.id) };
    }
    if (payload.gate !== 'G4') {
      return payload;
    }
    const current = await this.source.findG4Invoices({
      tx: undefined,
      sppgId: approval.sppgId,
      targets: payload.invoices.map((invoice) => invoice.invoiceId),
      includeLocked: true,
    });
    return {
      ...payload,
      invoices: payload.invoices.map(({ bankAccountHash, ...invoice }) => {
        const now = current.find((row) => row.id === invoice.invoiceId);
        const payment = now?.payment ?? null;
        return {
          ...invoice,
          accountMatches:
            now !== undefined && judgeAccount(now.account, bankAccountHash) === 'MATCHES',
          payment:
            payment === null ? null : { ...payment, sentAt: payment.sentAt?.toISOString() ?? null },
        };
      }),
    };
  }

  private async requireRun(runId: string | null): Promise<ApprovalRunRow> {
    const run = runId === null ? null : await this.approvals.findRun(runId);
    if (run === null) {
      throw new ApprovalError(
        'APPROVAL_RUN_REQUIRED',
        'request_approval hanya bisa dipanggil dari dalam satu agent run.',
      );
    }
    return run;
  }
}

/** The queue's view of a row. Never the payload: a queue is a list of titles. */
function toSummary(approval: ApprovalRow): ApprovalSummaryView {
  return {
    id: approval.id,
    runId: approval.runId,
    gate: approval.gate,
    status: approval.status,
    summary: approval.summary,
    payloadHash: approval.payloadHash,
    requiredRoles: [...approval.requiredRoles],
    createdAt: approval.createdAt.toISOString(),
    expiresAt: approval.expiresAt.toISOString(),
    decidedAt: approval.decidedAt?.toISOString() ?? null,
  };
}

/** What the trail says an approval is about, in that gate's own terms. */
function countPayload(payload: ApprovalPayload): Record<string, string | number> {
  switch (payload.gate) {
    case 'G1':
      return { orderCount: payload.orderCount, totalRupiah: payload.grandTotalRupiah };
    case 'G2':
      return { exceptionCount: payload.exceptionCount };
    case 'G3':
      return {
        lineCount: payload.lines.length,
        kind: payload.kind,
        totalClaimRupiah: payload.totalClaimRupiah,
      };
    case 'G4':
      return { invoiceCount: payload.invoiceCount, totalRupiah: payload.totalRupiah };
    case 'G5':
      return {
        periodSequence: payload.periodSequence,
        realisasiRupiah: payload.report.realisasiRupiah,
        carryOutRupiah: payload.report.carryOutRupiah,
        exceptionCount: payload.report.exceptions.length,
        reportHash: payload.report.reportHash,
      };
  }
}
