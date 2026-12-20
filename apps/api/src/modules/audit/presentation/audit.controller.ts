import { Controller, Get } from '@nestjs/common';
import type { AuditVerification } from '@dapurjaga/shared';

import { AuditService } from '../application/audit.service.js';

/**
 * The trail's one route (T-34 decision 9, BACKEND.md §4).
 *
 * Read-only, and that is the design: there is no POST, PATCH or DELETE for an
 * audit event anywhere in the API, because an endpoint that could write one by
 * hand would be an endpoint that could forge one (SECURITY.md).
 *
 * `GET /audit/verify` is the demo: change a row in the database and this turns
 * red at that row's number.
 *
 * No role guard yet: authentication arrives with its own task, and a guard that
 * accepted everybody would read as a control that exists. Recorded as an
 * assumption in the PR.
 */
@Controller({ path: 'audit', version: '1' })
export class AuditController {
  public constructor(private readonly audit: AuditService) {}

  @Get('verify')
  public async verify(): Promise<AuditVerification> {
    return this.audit.verifyActive();
  }
}
