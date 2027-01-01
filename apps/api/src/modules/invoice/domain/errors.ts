import { INVOICE_ERROR_STATUS, type InvoiceErrorCode } from '@dapurjaga/shared';

/** A refusal of `/invoices` or of `match_invoice` (BACKEND.md §3). Pure. */
export class InvoiceError extends Error {
  public constructor(
    public readonly code: InvoiceErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'InvoiceError';
  }

  public get status(): number {
    return INVOICE_ERROR_STATUS[this.code];
  }
}
