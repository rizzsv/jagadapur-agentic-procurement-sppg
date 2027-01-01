import { Injectable } from '@nestjs/common';
import {
  canonicalJson,
  G3PayloadLineSchema,
  InvoiceMatchResultSchema,
  MATCH_INVOICE_LIMIT,
  type InvoiceMatchResult,
  type MatchedInvoice,
  type MatchInvoiceResult,
} from '@dapurjaga/shared';

import { assertOrdersWritable } from '../../../common/period/period-lock.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { ClaimRepository } from '../../outbox/claim.repository.js';
import type { RuleParams } from '../../rules/domain/rule-params.js';
import { RulesService } from '../../rules/rules.service.js';
import { InvoiceError } from '../domain/errors.js';
import { wrapBillTexts } from '../domain/bill-texts.js';
import { scoreLines } from '../domain/match-summary.js';
import { isSettled, matchInvoice, type MatchClaim } from '../domain/three-way-match.js';
import { InvoiceRepository, type MatchActor } from '../infrastructure/invoice.repository.js';
import { findMatchSources, type MatchSource } from '../infrastructure/match-source.js';

type Tx = Prisma.TransactionClient;

export interface MatchRequest {
  sppgId: string;
  /** Ids or numbers; none for every bill that is not matched yet. */
  targets: readonly string[];
  /** A run's locked version, or a day whose rules apply. */
  rules: { version: number } | { asOf: Date };
  actor: MatchActor;
}

/**
 * Matches bills, for the agent's tool and for `POST /invoices/:id/match` (T-50).
 *
 * One transaction. Safe to repeat: a settled bill gives back the answer it has,
 * and a verdict that did not change is not written or audited again.
 */
@Injectable()
export class InvoiceMatcher {
  public constructor(
    private readonly invoices: InvoiceRepository,
    private readonly claims: ClaimRepository,
    private readonly rules: RulesService,
  ) {}

  public async match(request: MatchRequest): Promise<MatchInvoiceResult> {
    const { params, version } =
      'asOf' in request.rules
        ? await this.rules.getActive(request.rules.asOf)
        : await this.rules.getByVersion(request.rules.version);
    return this.invoices.inTransaction(async (tx) => {
      const { ids, remainingCount } = await this.select(tx, request);
      const matched: { row: MatchedInvoice; result: InvoiceMatchResult | null }[] = [];
      // One at a time: two bills for one order must see each other's outcome.
      for (const id of ids) {
        const [source] = await findMatchSources(tx, { id });
        if (source !== undefined) {
          matched.push(
            await this.matchOne(tx, source, { ...request, params, ruleConfigVersion: version }),
          );
        }
      }
      const rows = matched.map(({ row }) => row);
      const count = (verdict: MatchedInvoice['verdict']): number =>
        rows.filter((row) => row.verdict === verdict).length;
      return {
        matched: count('MATCHED'),
        disputed: count('DISPUTED'),
        waiting: count('WAITING'),
        ...scoreLines(matched.flatMap(({ result }) => (result === null ? [] : [result]))),
        remainingCount,
        invoices: rows,
      };
    });
  }

  /**
   * The bills to match, locked. Naming one of a closed period is refused
   * (BACKEND.md §2.9); "every bill" passes over them, since none is still open.
   */
  private async select(
    tx: Tx,
    { sppgId, targets }: MatchRequest,
  ): Promise<{ ids: string[]; remainingCount: number }> {
    const everything = targets.length === 0;
    const found = await tx.invoice.findMany({
      where: {
        purchaseOrder: { period: { sppgId, ...(everything ? { lockedAt: null } : {}) } },
        ...(everything
          ? { status: { in: ['RECEIVED', 'DISPUTED'] } }
          : { OR: [{ id: { in: [...targets] } }, { number: { in: [...targets] } }] }),
      },
      orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
      select: { id: true, number: true, purchaseOrderId: true },
    });
    const missing = targets.filter(
      (target) => !found.some(({ id, number }) => id === target || number === target),
    );
    if (missing.length > 0) {
      throw new InvoiceError('INVOICE_NOT_FOUND', `Tagihan ${missing.join(', ')} tidak ada.`);
    }
    const chosen = everything ? found.slice(0, MATCH_INVOICE_LIMIT) : found;
    const ids = chosen.map(({ id }) => id);
    await assertOrdersWritable(tx, { invoices: { some: { id: { in: ids } } } });
    await this.invoices.lock(tx, {
      orderIds: chosen.map(({ purchaseOrderId }) => purchaseOrderId),
      invoiceIds: ids,
    });
    return { ids, remainingCount: found.length - chosen.length };
  }

  private async matchOne(
    tx: Tx,
    source: MatchSource,
    request: MatchRequest & { params: RuleParams; ruleConfigVersion: number },
  ): Promise<{ row: MatchedInvoice; result: InvoiceMatchResult | null }> {
    const stored =
      source.matchResult === null ? null : InvoiceMatchResultSchema.parse(source.matchResult);
    if (isSettled(source.status)) {
      return { row: toRow(source, stored), result: stored };
    }

    const { sppgId, actor, params, ruleConfigVersion } = request;
    const result = matchInvoice({
      ...source.input,
      claims: await this.findClaims(tx, sppgId, source.goodsReceiptIds),
      params,
      ruleConfigVersion,
    });
    // Compared by canonical form: Postgres does not keep the order of JSON keys.
    if (stored === null || canonicalJson(stored) !== canonicalJson(result)) {
      await this.invoices.saveMatch(tx, source, { result, sppgId, actor });
    }
    return { row: toRow(source, result), result };
  }

  private async findClaims(
    tx: Tx,
    sppgId: string,
    goodsReceiptIds: readonly string[],
  ): Promise<MatchClaim[]> {
    const claims: MatchClaim[] = [];
    for (const goodsReceiptId of goodsReceiptIds) {
      const claim = await this.claims.findActiveClaimForReceipt(tx, { sppgId, goodsReceiptId });
      if (claim !== null) {
        claims.push({ ...claim, lines: G3PayloadLineSchema.array().parse(claim.lines) });
      }
    }
    return claims;
  }
}

/** Without a result it was matched before there was one: the whole bill is due. */
function toRow(source: MatchSource, result: InvoiceMatchResult | null): MatchedInvoice {
  const amountRupiah = source.input.amountRupiah.toString();
  const outsideTexts = wrapBillTexts(source.number, source.lines);
  return {
    invoiceId: source.id,
    number: source.number,
    poNumber: source.input.poNumber,
    verdict: result?.verdict ?? 'MATCHED',
    amountRupiah,
    creditRupiah: result?.creditRupiah ?? '0',
    payableRupiah: result?.payableRupiah ?? amountRupiah,
    reason: result?.reasons.join(' ') ?? '',
    ...(outsideTexts.length === 0 ? {} : { outsideTexts }),
  };
}
