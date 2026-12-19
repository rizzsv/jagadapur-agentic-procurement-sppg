/**
 * Errors the rule-parameter domain raises. Pure: no Nest, no HTTP
 * (BACKEND.md §2.2). The service layer maps `code` onto a status.
 */

export type RuleConfigErrorCode =
  | 'RULE_PARAMS_INVALID'
  | 'RULE_CONFIG_NOT_FOUND'
  | 'RULE_CONFIG_VERSION_NOT_FOUND'
  | 'REFERENCE_PRICE_NOT_FOUND';

/**
 * A rule parameter problem. Carries a code because the message is Indonesian
 * prose for a human and the code is what the API and the tests match on
 * (BACKEND.md §3).
 */
export class RuleConfigError extends Error {
  public readonly code: RuleConfigErrorCode;

  public constructor(code: RuleConfigErrorCode, message: string) {
    super(message);
    this.name = 'RuleConfigError';
    this.code = code;
  }
}
