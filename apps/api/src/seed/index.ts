/**
 * The synthetic data set, as one callable function (T-23, T-46).
 *
 * `seedAll` takes a client rather than making one, so the same code serves the
 * CLI (`pnpm prisma db seed`) and the demo reset (KAN-45), which runs it inside
 * its own transaction. It lives under `src/` for that reason: the deployed
 * image runs `dist/`, and a seed left in `prisma/` would not be in it.
 *
 * Order matters and is not alphabetical: ingredients and suppliers before
 * anything that points at them, periods before the menu, and the scenarios
 * last, because every one of them references rows the earlier steps created.
 *
 * Everything is an upsert on a natural key — kitchen code, ingredient code,
 * supplier code, period sequence, service date — so running it twice leaves the
 * same rows rather than a second copy. The one exception is `RuleConfig`, which
 * is append-only and has `ensureInitialRuleConfig` to itself.
 */

import type { Prisma } from '../generated/prisma/client.js';

import { seedIngredients } from './ingredients.js';
import { seedMenu } from './menu.js';
import { ACTIVE_SERVICE_DATES, PREVIOUS_SERVICE_DATES, seedPeriods } from './periods.js';
import { seedReferencePrices } from './reference-prices.js';
import { seedScenarios } from './scenarios.js';
import { seedOrganisation, USERS } from './sppg-users.js';
import { seedStock } from './stock.js';
import { seedSuppliers } from './suppliers.js';

export interface SeedSummary {
  readonly sppgId: string;
  readonly activePeriodId: string;
  readonly previousPeriodId: string;
  readonly ingredientCount: number;
  readonly supplierCount: number;
}

/** The account that records goods receipts in the scenarios. */
const RECEIPT_RECORDER_EMAIL = 'dimas@melati.example';

export async function seedAll(prisma: Prisma.TransactionClient): Promise<SeedSummary> {
  const organisation = await seedOrganisation(prisma);
  const ingredientIdByCode = await seedIngredients(prisma);
  await seedReferencePrices(prisma, ingredientIdByCode);
  const supplierIdByCode = await seedSuppliers(prisma, organisation.sppgId);
  const periods = await seedPeriods(prisma, organisation.sppgId);
  await seedMenu(prisma, {
    periodId: periods.activePeriodId,
    serviceDates: ACTIVE_SERVICE_DATES,
    ingredientIdByCode,
  });
  // The report of the period before needs its budget, which is its menu's (T-51).
  await seedMenu(prisma, {
    periodId: periods.previousPeriodId,
    serviceDates: PREVIOUS_SERVICE_DATES,
    ingredientIdByCode,
  });
  await seedStock(prisma, { sppgId: organisation.sppgId, ingredientIdByCode });

  const recordedById = organisation.userIdByEmail.get(RECEIPT_RECORDER_EMAIL);
  if (recordedById === undefined) {
    throw new Error(`Pengguna pencatat penerimaan tidak ada: ${RECEIPT_RECORDER_EMAIL}`);
  }
  await seedScenarios(prisma, {
    previousPeriodId: periods.previousPeriodId,
    activePeriodId: periods.activePeriodId,
    ingredientIdByCode,
    supplierIdByCode,
    recordedById,
  });

  return {
    sppgId: organisation.sppgId,
    activePeriodId: periods.activePeriodId,
    previousPeriodId: periods.previousPeriodId,
    ingredientCount: ingredientIdByCode.size,
    supplierCount: supplierIdByCode.size,
  };
}

export { USERS };
export { ensureInitialRuleConfig } from './rule-config.js';
export { INGREDIENTS } from './ingredients.js';
export { SUPPLIERS, CHANGED_ACCOUNT_SUPPLIER_CODE, previousBankAccountHash } from './suppliers.js';
export { REFERENCE_PRICES, REFERENCE_PRICE_EFFECTIVE_FROM } from './reference-prices.js';
export { STOCK_ITEMS, STOCK_COUNTED_AT } from './stock.js';
export {
  ACTIVE_PERIOD_SEQUENCE,
  ACTIVE_SERVICE_DATES,
  INGREDIENT_BUDGET_RUPIAH,
  PORTIONS_GROUP_A,
  PORTIONS_GROUP_B,
  PREVIOUS_PERIOD_SEQUENCE,
  utcDate,
} from './periods.js';
export { UNMATCHED_INVOICES, WRONG_INVOICES } from './invoices.js';
export { PORTIONS_PER_DAY } from './menu.js';
export { SPPG_CODE, SPPG_MAX_PORTIONS_DAILY, SPPG_PRICE_ZONE } from './sppg-users.js';
export {
  CHILLI_ABOVE_HAP_RUPIAH,
  MINYAKITA_LISTING_NAME,
  MINYAKITA_SUPPLIER_CODE,
  SHORTFALL_INVOICE_NUMBER,
  SHORTFALL_ORDERED_KG,
  SHORTFALL_PO_NUMBER,
  SHORTFALL_RECEIPT_ID,
  SHORTFALL_RECEIVED_KG,
  SHORTFALL_SUPPLIER_CODE,
  CHANGED_ACCOUNT_INVOICE_NUMBER,
  CHANGED_ACCOUNT_PO_NUMBER,
  PAYABLE_INVOICES,
  TRAPPED_RECEIPT_NOTE,
} from './scenarios.js';
export { TRAPPED_INVOICE_LINE, TRAPPED_INVOICE_NUMBER } from './invoices.js';
