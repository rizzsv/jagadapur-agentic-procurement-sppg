import type { Prisma } from '../generated/prisma/client.js';
import {
  INITIAL_RULE_CONFIG_EFFECTIVE_FROM,
  INITIAL_RULE_CONFIG_NOTE,
  INITIAL_RULE_CONFIG_VERSION,
  INITIAL_RULE_PARAMS,
} from '../modules/rules/domain/initial-rule-config.js';
import { parseRuleParams } from '../modules/rules/domain/rule-params.js';

/**
 * Rule parameters version 1 (T-26 §7). Answers whether it had to be written.
 *
 * `create` rather than `upsert`: `RuleConfig` is append only, so a version that
 * already exists must not be rewritten by a re-run. A changed parameter is a
 * new version row, which is what `AgentRun.ruleConfigVersion` depends on.
 *
 * The figures are validated here before they are written, with the same schema
 * that validates them on every read: a typo in the seed fails at seed time
 * instead of at the first agent run.
 */
export async function ensureInitialRuleConfig(prisma: Prisma.TransactionClient): Promise<boolean> {
  parseRuleParams(INITIAL_RULE_PARAMS, INITIAL_RULE_CONFIG_VERSION);

  const existing = await prisma.ruleConfig.findUnique({
    where: { version: INITIAL_RULE_CONFIG_VERSION },
    select: { version: true },
  });
  if (existing !== null) {
    return false;
  }

  await prisma.ruleConfig.create({
    data: {
      version: INITIAL_RULE_CONFIG_VERSION,
      effectiveFrom: INITIAL_RULE_CONFIG_EFFECTIVE_FROM,
      note: INITIAL_RULE_CONFIG_NOTE,
      params: INITIAL_RULE_PARAMS,
    },
  });
  return true;
}
