import { Inject, Injectable } from '@nestjs/common';
import {
  wrapUntrusted,
  type ApprovalGate,
  type ApprovalPayload,
  type G3ApprovalPayload,
  type G4ApprovalPayload,
  type G5ApprovalPayload,
  type OutsideText,
} from '@dapurjaga/shared';

import { ApprovalError } from '../domain/errors.js';
import { buildG1Payload } from '../domain/g1-payload.js';
import { draftHash } from '../../../common/hashing/draft-hash.js';
import { buildG2Payload } from '../domain/g2-payload.js';
import { buildG3Payload } from '../domain/g3-payload.js';
import { buildG4Payload } from '../domain/g4-payload.js';
import { wrapBillTexts } from '../../invoice/domain/bill-texts.js';
import { buildG5Payload } from '../domain/g5-payload.js';
import { wrapReportTexts } from '../../report/domain/report-texts.js';
import { PeriodReportRepository } from '../../report/infrastructure/period-report.repository.js';
import { PeriodLockedError } from '../../../common/period/period-lock.js';
import { jakartaCalendarDate } from '../../quote/domain/rfq-day.js';
import {
  ApprovalSourceRepository,
  type ComplianceSnapshot,
} from '../infrastructure/approval-source.repository.js';
import type { ApprovalRunRow, ApprovalTx } from '../infrastructure/approval.repository.js';

/**
 * How a gate's payload gets built (T-38 decision 4).
 *
 * A registry per gate rather than a switch inside the service, because the
 * three tasks after this one each add exactly one gate — G2 (T-42), G3 (T-49)
 * and G4 (T-43) — and the thing they must not have to touch is the service
 * that hashes, stores, decides and expires. A new gate is a new builder in this
 * file's map and nothing else.
 *
 * Every builder is called twice in the life of an approval, and that symmetry
 * is the whole security property: once when the approval is created, and again
 * by the executor against the database as it then stands. If the two calls
 * disagree by one rupiah, the hashes differ and the action is refused
 * (BACKEND.md §5.3). So a builder must read the database and nothing else — no
 * clock, no model argument, no cached snapshot.
 */

export interface PayloadBuildRequest {
  run: ApprovalRunRow;
  /**
   * The agent's reason, when the caller has one (T-42).
   *
   * Only G2 puts it inside the payload, and only at creation: the executor
   * rebuilds the payload without it, and `assertPayloadUnchanged` therefore
   * re-inserts the stored reason before hashing. A reason that could differ
   * between the two calls would make every G2 fail its own hash check.
   */
  reason?: string | undefined;
  /**
   * The audit seq of the check this payload quotes, when rebuilding (G2 only).
   *
   * Creation leaves it out. The rebuild sets it from the stored payload so the
   * findings hashed are the ones the approver saw.
   */
  checkedSeq?: number | undefined;
  /** The stored payload when rebuilding a G3, G4 or G5, which fixes its targets. */
  signed?: G3ApprovalPayload | G4ApprovalPayload | G5ApprovalPayload | undefined;
  /** The run's clock, for the day a new G4 schedules on. */
  asOf?: Date | undefined;
  /** The ids the agent named, or undefined for "all of this period's drafts". */
  targetIds: readonly string[] | undefined;
  /**
   * The transaction to read through, when the caller has one.
   *
   * The executor's gate rebuilds the payload inside the transaction it is about
   * to run the handler in, so that the rows it hashes are the rows the handler
   * acts on. Creating an approval has no transaction to join and leaves this
   * out.
   */
  tx: ApprovalTx | undefined;
}

export interface PayloadBuildResult {
  /** Whichever gate's payload the builder produced. */
  payload: ApprovalPayload;
  summary: string;
  /** The rule check the payload quotes, for the card's context block. */
  compliance: ComplianceSnapshot;
  /**
   * Free text behind the payload, wrapped for the model (T-55). Beside the
   * payload and not in it: what is signed stays as it was written.
   */
  outsideTexts?: readonly OutsideText[];
}

export interface ApprovalPayloadBuilder {
  build(request: PayloadBuildRequest): Promise<PayloadBuildResult>;
}

/** G1: a snapshot of the draft purchase orders about to be sent (decision 4). */
@Injectable()
export class G1PayloadBuilder implements ApprovalPayloadBuilder {
  public constructor(private readonly source: ApprovalSourceRepository) {}

  public async build(request: PayloadBuildRequest): Promise<PayloadBuildResult> {
    const drafts = await this.source.findG1Drafts({
      periodId: request.run.periodId,
      targetIds: request.targetIds,
      tx: request.tx,
    });
    const ingredientCodeById = await this.source.findIngredientCodes(
      drafts.flatMap((draft) => draft.lines.map((line) => line.ingredientId)),
      request.tx,
    );
    const compliance = await this.source.findLastComplianceCheck(request.run.id, 'SOURCE', {
      tx: request.tx,
    });

    if (
      request.tx === undefined &&
      drafts.length > 0 &&
      compliance.draftHash !== draftHash(drafts)
    ) {
      throw new ApprovalError(
        'COMPLIANCE_REQUIRED',
        'Draf berbeda. Jalankan check_compliance lagi.',
      );
    }
    const built = buildG1Payload({
      periodId: request.run.periodId,
      runId: request.run.id,
      ruleConfigVersion: request.run.ruleConfigVersion,
      drafts,
      ingredientCodeById,
      compliance: {
        verdict: compliance.verdict,
        failedRuleCodes: compliance.failedRuleCodes,
      },
    });

    return { ...built, compliance };
  }
}

/**
 * G2: the rule findings the agent is asking a human to waive (T-42).
 *
 * Reads the findings off the run's own trail rather than re-running the rules:
 * what has to be hashed is what the approver was shown, not what today's
 * parameters would say (ADR-008). A run whose trail holds no findings has
 * nothing to waive, and `buildG2Payload` refuses with `APPROVAL_TARGET_EMPTY`.
 */
@Injectable()
export class G2PayloadBuilder implements ApprovalPayloadBuilder {
  public constructor(private readonly source: ApprovalSourceRepository) {}

  public async build(request: PayloadBuildRequest): Promise<PayloadBuildResult> {
    // Bounded by the check the approval was created against, when there is
    // one. Creation passes nothing (it is building the payload the check is
    // quoted into); the rebuild passes the stored `checkedSeq`, so a later
    // `check_compliance` — which marks these findings `excepted: true` — can
    // never change what gets hashed.
    const compliance = await this.source.findLastComplianceCheck(request.run.id, 'SOURCE', {
      tx: request.tx,
      checkedSeq: request.checkedSeq,
    });

    if (request.checkedSeq === undefined && compliance.seq !== null) {
      const drafts = await this.source.findG1Drafts({
        periodId: request.run.periodId,
        targetIds: undefined,
        tx: request.tx,
      });
      if (compliance.draftHash !== draftHash(drafts))
        throw new ApprovalError(
          'COMPLIANCE_REQUIRED',
          'Draf berbeda. Jalankan check_compliance lagi.',
        );
    }
    const built = buildG2Payload({
      periodId: request.run.periodId,
      runId: request.run.id,
      ruleConfigVersion: request.run.ruleConfigVersion,
      verdict: compliance.verdict ?? 'NEEDS_EXCEPTION',
      // A rebuilt payload has no check to read; it takes the cutoff from the
      // one it stored rather than the newest, so `compliance.findings` may be
      // empty while the stored payload is not.
      checkedSeq: request.checkedSeq ?? compliance.seq ?? 0,
      findings: compliance.findings.filter((f) => !f.excepted),
      priceComparisons: compliance.priceComparisons,
      // Required rather than defaulted: a waiver with no stated reason is a
      // signature on nothing, and the card would have a blank where the
      // argument belongs.
      reason: request.reason ?? '',
    });

    return { ...built, compliance };
  }
}

/** G3: what one delivery came up short, at the price that was ordered (T-49). */
@Injectable()
export class G3PayloadBuilder implements ApprovalPayloadBuilder {
  public constructor(private readonly source: ApprovalSourceRepository) {}

  public async build(request: PayloadBuildRequest): Promise<PayloadBuildResult> {
    const { run, tx } = request;
    const signed = request.signed?.gate === 'G3' ? request.signed : undefined;
    const targets = signed === undefined ? (request.targetIds ?? []) : [signed.goodsReceiptId];
    const receipts = await this.source.findG3Receipts({ tx, sppgId: run.sppgId, targets });
    const built = buildG3Payload({
      targets,
      receipts,
      ingredients: await this.source.findIngredientNames(
        receipts.flatMap((receipt) => receipt.lines.map((line) => line.ingredientId)),
        tx,
      ),
      toleranceBasisPoints: await this.source.findInvoiceTolerance(run.ruleConfigVersion, tx),
      ruleConfigVersion: run.ruleConfigVersion,
      isRebuild: signed !== undefined,
    });
    const { goodsReceiptId, lines } = built.payload;
    return {
      ...built,
      compliance: await this.source.findLastComplianceCheck(run.id),
      outsideTexts: lines.flatMap(({ ingredientCode, note }) => {
        const text = wrapUntrusted('catatan_penerimaan', note);
        return text === null ? [] : [{ source: `${goodsReceiptId}/${ingredientCode}`, text }];
      }),
    };
  }
}

/** G4: the invoices to pay, with the account each supplier has now (T-43). */
@Injectable()
export class G4PayloadBuilder implements ApprovalPayloadBuilder {
  public constructor(private readonly source: ApprovalSourceRepository) {}

  public async build(request: PayloadBuildRequest): Promise<PayloadBuildResult> {
    const { run, tx } = request;
    const signed = request.signed?.gate === 'G4' ? request.signed : undefined;
    const scheduledFor =
      signed?.scheduledFor ??
      (request.asOf === undefined ? undefined : jakartaCalendarDate(request.asOf));
    if (scheduledFor === undefined) {
      throw new Error('G4 butuh jam run saat dibuat, atau payload tersimpan saat dibangun ulang.');
    }
    const targets = signed?.invoices.map((invoice) => invoice.invoiceId) ?? request.targetIds ?? [];
    const invoices = await this.source.findG4Invoices({ tx, sppgId: run.sppgId, targets });
    const built = buildG4Payload({
      periodId: run.periodId,
      runId: run.id,
      scheduledFor,
      targets,
      invoices,
      signed,
    });
    return {
      ...built,
      compliance: await this.source.findLastComplianceCheck(run.id),
      outsideTexts: invoices.flatMap(({ number, lines }) => wrapBillTexts(number, lines)),
    };
  }
}

/**
 * G5: the whole report of the run's own period (T-51).
 *
 * The rebuild reads it with the period's row locked, so the report that is
 * compared with the signed one is the report that gets locked.
 */
@Injectable()
export class G5PayloadBuilder implements ApprovalPayloadBuilder {
  public constructor(
    private readonly reports: PeriodReportRepository,
    private readonly source: ApprovalSourceRepository,
  ) {}

  public async build({ run, tx, signed, asOf }: PayloadBuildRequest): Promise<PayloadBuildResult> {
    const { sppgId, periodId, ruleConfigVersion } = run;
    const request = { sppgId, periodId, ruleConfigVersion };
    if (tx === undefined) {
      const lock = await this.reports.findLock(sppgId, periodId);
      if (lock !== null && lock.lockedAt !== null) {
        throw new PeriodLockedError(lock.sequence);
      }
    }
    const report =
      tx === undefined
        ? await this.reports.read(request)
        : await this.reports.readForLock(request, tx);
    if (report === null || (signed === undefined && asOf === undefined)) {
      throw new Error('G5 butuh periode run dan jam run saat dibuat.');
    }
    const built = buildG5Payload({ report, asOf: signed === undefined ? (asOf ?? null) : null });
    return {
      ...built,
      compliance: await this.source.findLastComplianceCheck(run.id),
      outsideTexts: wrapReportTexts(report),
    };
  }
}

/** The builders, keyed by gate. Bound in `ApprovalModule`. */
export const APPROVAL_PAYLOAD_BUILDERS = Symbol('APPROVAL_PAYLOAD_BUILDERS');
export type ApprovalPayloadBuilderMap = Partial<Record<ApprovalGate, ApprovalPayloadBuilder>>;

@Injectable()
export class ApprovalPayloadRegistry {
  public constructor(
    @Inject(APPROVAL_PAYLOAD_BUILDERS) private readonly builders: ApprovalPayloadBuilderMap,
  ) {}

  /**
   * The builder for a gate, or a named refusal.
   *
   * A refusal rather than an empty payload, because a gate with no builder is a
   * gate nobody has decided the content of yet, and an approval whose payload
   * is `{}` would hash perfectly well and authorise anything.
   */
  public builderFor(gate: ApprovalGate): ApprovalPayloadBuilder {
    const builder = this.builders[gate];
    if (builder === undefined) {
      throw new ApprovalError(
        'APPROVAL_GATE_UNSUPPORTED',
        `Gerbang ${gate} belum punya pembangun payload. G1 sampai G5 tersedia.`,
        { gate },
      );
    }
    return builder;
  }

  public async build(
    gate: ApprovalGate,
    request: PayloadBuildRequest,
  ): Promise<PayloadBuildResult> {
    return this.builderFor(gate).build(request);
  }
}
