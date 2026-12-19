/**
 * Choosing which version of the rule parameters applies (T-26, ADR-008).
 *
 * Pure module: the clock is an argument, never read here (CLEAN_CODE.md §3).
 * That is what lets a test pin "now" and what lets a run that started on
 * version 1 keep being judged against version 1 after version 2 goes live.
 */

import { RuleConfigError } from './errors.js';
import {
  parseRuleParams,
  serializeRuleParams,
  type RuleParams,
  type RuleParamsJson,
} from './rule-params.js';

/** The minimum a version-selection decision needs. */
export interface RuleConfigSummary {
  version: number;
  effectiveFrom: Date;
}

/** A `RuleConfig` row as the repository reads it, `params` still unvalidated. */
export interface RuleConfigRow extends RuleConfigSummary {
  params: unknown;
  note: string | null;
}

/** A `RuleConfig` row with its parameters validated. */
export interface RuleConfigRecord extends RuleConfigSummary {
  params: RuleParams;
  note: string | null;
}

/**
 * The version in force at `at`: the highest version whose `effectiveFrom` has
 * passed.
 *
 * Highest version rather than latest `effectiveFrom`, because version is the
 * identity the audit trail and `AgentRun.ruleConfigVersion` carry; two rows
 * sharing an `effectiveFrom` must still resolve to exactly one of them. A
 * version dated in the future is ignored, which is how a change can be staged
 * ahead of the day it takes effect. No effective version at all is an error,
 * never an empty parameter set.
 */
export function resolveActiveVersion<T extends RuleConfigSummary>(
  configs: readonly T[],
  at: Date,
): T {
  let active: T | undefined;
  for (const config of configs) {
    if (config.effectiveFrom.getTime() > at.getTime()) {
      continue;
    }
    if (active === undefined || config.version > active.version) {
      active = config;
    }
  }

  if (active === undefined) {
    throw new RuleConfigError(
      'RULE_CONFIG_NOT_FOUND',
      `Tidak ada versi parameter aturan yang berlaku pada ${at.toISOString()}. Jalankan seed RuleConfig lebih dulu.`,
    );
  }
  return active;
}

/** Validates a row's `params`, naming the version in the error (T-26 §2). */
export function parseRuleConfig(row: RuleConfigRow): RuleConfigRecord {
  return {
    version: row.version,
    effectiveFrom: row.effectiveFrom,
    params: parseRuleParams(row.params, row.version),
    note: row.note,
  };
}

/** What `GET /api/v1/rules/active` returns (BACKEND.md §3). */
export interface RuleConfigView {
  version: number;
  effectiveFrom: string;
  note: string | null;
  params: RuleParamsJson;
}

/** Renders a validated record for the API: ISO dates, money as strings. */
export function toRuleConfigView(record: RuleConfigRecord): RuleConfigView {
  return {
    version: record.version,
    effectiveFrom: record.effectiveFrom.toISOString(),
    note: record.note,
    params: serializeRuleParams(record.params),
  };
}
