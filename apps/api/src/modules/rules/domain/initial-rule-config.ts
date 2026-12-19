/**
 * Version 1 of the rule parameters, as the seed writes it (T-26 §7).
 *
 * It lives here rather than inline in the seed so the same figures are what the
 * tests assert against and what the API serves: one copy, validated by the same
 * schema as every later version.
 *
 * Four of these are **[Asumsi]** and are marked as such in `RuleParamsSchema`
 * too. They are waiting on OD-5 (verification of the Dossier figures, T-37) and
 * are expected to be replaced by a version 2 row, not edited in place.
 */

import type { RuleParamsJson } from './rule-params.js';

/** The seed's version number. Later changes append, never overwrite. */
export const INITIAL_RULE_CONFIG_VERSION = 1;

/** Start of the programme period this parameter set covers (UTC). */
export const INITIAL_RULE_CONFIG_EFFECTIVE_FROM = new Date('2026-12-01T00:00:00.000Z');

export const INITIAL_RULE_CONFIG_NOTE = 'Nilai awal; [Asumsi] menunggu verifikasi OD-5';

export const INITIAL_RULE_PARAMS: RuleParamsJson = {
  minSuppliers: 15,
  maxSupplierShare: 0.2,
  localSupplierTarget: 0.5,
  invoiceTolerance: 0.02,
  maxPortionsPerDay: 3000,
  ingredientBudgetPerPortion: {
    kelompokA: '8000',
    kelompokB: '10000',
  },
  maxOperationalPerPortion: '3000',
  forbiddenItems: ['Minyakita', 'LPG 3 kg', 'beras SPHP'],
  mandatoryPortalItems: ['beras', 'minyak', 'ayam', 'telur', 'sapi', 'ikan', 'susu'],
};
