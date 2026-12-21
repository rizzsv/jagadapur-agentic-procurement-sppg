import { Inject, Injectable } from '@nestjs/common';
import type { ApprovalGate } from '@dapurjaga/shared';

import { ApprovalError } from '../domain/errors.js';
import { buildG1Payload, type BuiltApprovalPayload } from '../domain/g1-payload.js';
import {
  ApprovalSourceRepository,
  type ComplianceSnapshot,
} from '../infrastructure/approval-source.repository.js';
import type { ApprovalRunRow, ApprovalTx } from '../infrastructure/approval.repository.js';

/**
 * How a gate's payload gets built (T-38 decision 4).
 *
 * A registry per gate rather than a switch inside the service, because the
 * three tasks after this one each add exactly one gate — G2 (T-42), G3 (T-41)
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

export interface PayloadBuildResult extends BuiltApprovalPayload {
  /** The rule check the payload quotes, for the card's context block. */
  compliance: ComplianceSnapshot;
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
    const compliance = await this.source.findLastComplianceCheck(
      request.run.id,
      'SOURCE',
      request.tx,
    );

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
        `Gerbang ${gate} belum punya pembangun payload. G1 tersedia; G2-G5 menyusul (T-41, T-42, T-43).`,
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
