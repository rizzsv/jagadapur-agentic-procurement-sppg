import { Controller, Get } from '@nestjs/common';

import { toRuleConfigView, type RuleConfigView } from './domain/rule-config.js';
import { RulesService } from './rules.service.js';

/**
 * Read-only by decision (T-26 §5): there is no write endpoint and no admin
 * page in the MVP. A parameter change is a new seeded version, reviewed in a
 * pull request, which is the whole point of keeping the numbers in data.
 *
 * Thin by rule (BACKEND.md §2.1).
 */
@Controller({ path: 'rules', version: '1' })
export class RulesController {
  public constructor(private readonly rulesService: RulesService) {}

  /**
   * The parameters a run started now would be judged against. The version
   * number is part of the response so a report or a screenshot can be tied
   * back to the exact figures behind it.
   */
  @Get('active')
  public async active(): Promise<RuleConfigView> {
    return toRuleConfigView(await this.rulesService.getActive());
  }
}
