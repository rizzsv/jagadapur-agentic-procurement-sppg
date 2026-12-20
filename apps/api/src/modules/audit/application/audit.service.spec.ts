import { describe, expect, it } from '@jest/globals';

import type { PrismaService } from '../../../prisma/prisma.service.js';
import { toSignedFields, type AuditChainLink, type AuditRecordInput } from '../domain/event.js';
import { GENESIS_HASH, hashChainLink } from '../domain/hash.js';
import type { AuditRepository } from '../infrastructure/audit.repository.js';
import { type AuditEventRow, type AuditTx } from '../infrastructure/audit.repository.js';

import { AuditService } from './audit.service.js';

/**
 * What `record` does before it writes (T-34 decision 4).
 *
 * Two things, in this order and no other: take the kitchen's lock, then read
 * the chain's end. Reading first and locking afterwards is the race the lock
 * exists to prevent, and no integration test would catch it reliably — it needs
 * exactly the wrong interleaving. So the order is asserted here.
 */

const CLOCK = new Date('2027-01-04T03:00:00.000Z');

const INPUT: AuditRecordInput = {
  sppgId: 'sppg-1',
  occurredAt: CLOCK,
  actorType: 'AGENT',
  actorId: null,
  actorRole: null,
  action: 'AGENT_RUN_STARTED',
  entityType: 'AgentRun',
  entityId: 'run-1',
  runId: 'run-1',
  stepId: null,
  beforeHash: null,
  afterHash: null,
  data: { promptVersion: 'v1' },
};

interface Harness {
  service: AuditService;
  calls: string[];
  appended: AuditChainLink[];
}

function buildHarness(
  last: { seq: number; hash: string } | null,
  chain: AuditEventRow[] = [],
): Harness {
  const calls: string[] = [];
  const appended: AuditChainLink[] = [];

  const repository = {
    lockChain: async () => {
      calls.push('lock');
      return Promise.resolve();
    },
    findLastLink: async () => {
      calls.push('read');
      return Promise.resolve(last);
    },
    append: async (_tx: AuditTx, link: AuditChainLink) => {
      calls.push('append');
      appended.push(link);
      return Promise.resolve({ id: 'audit-1' });
    },
    findChain: async () => Promise.resolve(chain),
    findByRun: async () => Promise.resolve(chain),
    findActiveSppgId: async () => Promise.resolve('sppg-1'),
  } as unknown as AuditRepository;

  const prisma = {
    $transaction: async (work: (tx: AuditTx) => Promise<unknown>) => work({} as unknown as AuditTx),
  } as unknown as PrismaService;

  return { service: new AuditService(repository, prisma, () => CLOCK), calls, appended };
}

describe('AuditService.record', () => {
  it('should lock the kitchen before it reads the end of the chain', async () => {
    const harness = buildHarness(null);

    await harness.service.record({} as unknown as AuditTx, INPUT);

    expect(harness.calls).toEqual(['lock', 'read', 'append']);
  });

  it('should start a kitchen at seq 1 with the genesis hash', async () => {
    const harness = buildHarness(null);

    const result = await harness.service.record({} as unknown as AuditTx, INPUT);

    expect(result.seq).toBe(1);
    expect(harness.appended[0]?.prevHash).toBe(GENESIS_HASH);
  });

  it('should continue from the chain it found, not from the genesis hash', async () => {
    const previous = 'a'.repeat(64);
    const harness = buildHarness({ seq: 7, hash: previous });

    const result = await harness.service.record({} as unknown as AuditTx, INPUT);

    expect(result.seq).toBe(8);
    expect(harness.appended[0]?.prevHash).toBe(previous);
  });

  it('should write the hash the verifier will recompute', async () => {
    const harness = buildHarness({ seq: 7, hash: 'b'.repeat(64) });

    await harness.service.record({} as unknown as AuditTx, INPUT);
    const link = harness.appended[0];
    if (link === undefined) {
      throw new Error('tidak ada event yang ditulis');
    }

    expect(link.hash).toBe(hashChainLink(link.prevHash, toSignedFields(link)));
  });

  it('should date the event from the caller, never from its own clock', async () => {
    const harness = buildHarness(null);
    const earlier = new Date('2027-01-03T01:00:00.000Z');

    await harness.service.record({} as unknown as AuditTx, { ...INPUT, occurredAt: earlier });

    expect(harness.appended[0]?.occurredAt).toBe(earlier);
  });
});

describe('AuditService.recordAlone', () => {
  it('should still take the lock, because the lock needs a transaction', async () => {
    const harness = buildHarness(null);

    await harness.service.recordAlone(INPUT);

    expect(harness.calls).toEqual(['lock', 'read', 'append']);
  });
});

describe('AuditService.verifyActive', () => {
  it('should call an empty trail valid rather than broken', async () => {
    const harness = buildHarness(null, []);

    const result = await harness.service.verifyActive();

    expect(result.valid).toBe(true);
    expect(result.eventCount).toBe(0);
    expect(result.sppgId).toBe('sppg-1');
  });
});
