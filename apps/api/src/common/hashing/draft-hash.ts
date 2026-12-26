import type { PurchaseOrderLine } from '@dapurjaga/shared';
import { hashPayload } from './payload-hash.js';

/** Bind the check to its exact input, independent of repository ordering. */
export function draftHash(
  rows: readonly {
    id: string;
    supplierId: string;
    supplierIsLocal: boolean;
    totalRupiah: bigint;
    lines: readonly PurchaseOrderLine[];
  }[],
) {
  return hashPayload(
    rows
      .map(({ id, supplierId, supplierIsLocal, totalRupiah, lines }) => ({
        id,
        supplierId,
        supplierIsLocal,
        totalRupiah: String(totalRupiah),
        lines: [...lines],
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  );
}
