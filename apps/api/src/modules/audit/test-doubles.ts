import type { PrismaService } from '../../prisma/prisma.service.js';

import { AuditService } from './application/audit.service.js';
import type { AuditRecordInput } from './domain/event.js';
import { AuditRepository, type AuditTx } from './infrastructure/audit.repository.js';

/**
 * Audit doubles for the tests of everything that writes one (T-34).
 *
 * Two of them, for two different questions:
 *
 *  - `recordingAudit` is for a unit test of a repository or a service that now
 *    takes an `AuditService`. It keeps what it was asked to record and touches
 *    no database, so a test about RFQ claims stays a test about RFQ claims and
 *    can still assert that the event was offered.
 *  - `realAudit` is for an integration test, where the point is the chain
 *    itself: a real repository, a real transaction, a real advisory lock, and a
 *    clock the test fixes so the hashes are reproducible.
 */

export interface RecordingAudit {
  service: AuditService;
  /** Every event the code under test asked for, in order. */
  recorded: AuditRecordInput[];
}

export function recordingAudit(): RecordingAudit {
  const recorded: AuditRecordInput[] = [];
  const service = {
    now: (): Date => new Date('2027-01-04T03:00:00.000Z'),
    record: async (_tx: AuditTx, input: AuditRecordInput) => {
      recorded.push(input);
      return Promise.resolve({ id: `audit-${String(recorded.length)}`, seq: recorded.length });
    },
    recordAlone: async (input: AuditRecordInput) => {
      recorded.push(input);
      return Promise.resolve({ id: `audit-${String(recorded.length)}`, seq: recorded.length });
    },
  } as unknown as AuditService;

  return { service, recorded };
}

/** The real service over a real database, with the test's own clock. */
export function realAudit(prisma: PrismaService, clock: () => Date): AuditService {
  return new AuditService(new AuditRepository(prisma), prisma, clock);
}
