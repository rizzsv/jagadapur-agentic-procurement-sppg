import { Injectable } from '@nestjs/common';
import {
  formatRupiah,
  multiplyRupiahByQuantity,
  parseQuantity,
  parseRupiah,
  serializeRupiah,
  type InvoiceDetail,
  type InvoiceList,
  type InvoiceStatus,
  type RecordInvoiceRequest,
} from '@dapurjaga/shared';

import type { AuthenticatedUser } from '../../../common/guards/authenticated-user.js';
import { DemoClock } from '../../../config/demo-clock.js';
import { InvoiceError } from '../domain/errors.js';
import { InvoiceRepository } from '../infrastructure/invoice.repository.js';

import { InvoiceMatcher } from './invoice-matcher.service.js';

/** Bills typed in by hand, and the exception queue (T-50, BACKEND.md §4). */
@Injectable()
export class InvoiceService {
  public constructor(
    private readonly invoices: InvoiceRepository,
    private readonly matcher: InvoiceMatcher,
    private readonly demoClock: DemoClock,
  ) {}

  public async record(
    request: RecordInvoiceRequest,
    user: AuthenticatedUser,
  ): Promise<InvoiceDetail> {
    const priced = request.lines.map((line) => ({
      ...line,
      totalRupiah: multiplyRupiahByQuantity(
        parseRupiah(line.unitPriceRupiah),
        parseQuantity(line.quantity),
      ),
    }));
    const total = priced.reduce((sum, line) => sum + line.totalRupiah, 0n);
    const amountRupiah = parseRupiah(request.amountRupiah);
    if (total !== amountRupiah) {
      throw new InvoiceError(
        'INVOICE_TOTAL_MISMATCH',
        `Jumlah semua baris ${formatRupiah(total)}, tetapi total tagihan ditulis ${formatRupiah(amountRupiah)}.`,
      );
    }

    const ids = await this.invoices.findIngredientIds(
      request.lines.map((line) => line.ingredientCode),
    );
    const id = await this.invoices.record(
      {
        poNumber: request.poNumber,
        number: request.number,
        issuedAt: new Date(request.issuedAt),
        amountRupiah,
        lines: priced.map(({ ingredientCode, totalRupiah, ...line }) => {
          const ingredientId = ids.get(ingredientCode);
          if (ingredientId === undefined) {
            throw new InvoiceError(
              'INVOICE_INGREDIENT_UNKNOWN',
              `Bahan ${ingredientCode} tidak ada di katalog.`,
            );
          }
          return { ...line, ingredientId, lineTotalRupiah: serializeRupiah(totalRupiah) };
        }),
      },
      user,
    );
    return this.findDetail(id, user);
  }

  public async findMany(user: AuthenticatedUser, status?: InvoiceStatus): Promise<InvoiceList> {
    return { invoices: await this.invoices.findMany(user.sppgId, status) };
  }

  public async findDetail(id: string, user: AuthenticatedUser): Promise<InvoiceDetail> {
    return this.invoices.findDetail(user.sppgId, id);
  }

  /** Matches one bill under the rules in force on the day the demo is set to. */
  public async match(id: string, user: AuthenticatedUser): Promise<InvoiceDetail> {
    const { status } = await this.findDetail(id, user);
    if (status === 'RECEIVED' || status === 'DISPUTED') {
      await this.matcher.match({
        sppgId: user.sppgId,
        targets: [id],
        rules: { asOf: this.demoClock.at(new Date()) },
        actor: { user, runId: null },
      });
    } else {
      // Nothing to write, but a locked period answers the same for every bill.
      await this.invoices.assertWritable(id);
    }
    return this.findDetail(id, user);
  }
}
