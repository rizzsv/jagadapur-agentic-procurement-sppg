import { describe, expect, it } from '@jest/globals';

import { canonicalJson } from '@dapurjaga/shared';

import { toSignedFields, type AuditChainLink, type AuditRecordInput } from './event.js';
import { GENESIS_HASH, hashChainLink, hashEntity, recomputeHash, sppgLockKey } from './hash.js';

/**
 * The chain hash (T-34 decision 3).
 *
 * If any of these can be made to pass with a weaker formula, the trail can be
 * rewritten without `GET /audit/verify` noticing, and PRD F5 is decoration.
 */

const AT = new Date('2027-01-04T03:00:00.000Z');

const INPUT: AuditRecordInput = {
  sppgId: 'sppg-1',
  occurredAt: AT,
  actorType: 'AGENT',
  actorId: null,
  actorRole: null,
  action: 'PO_DRAFTS_CREATED',
  entityType: 'Period',
  entityId: 'period-1',
  runId: 'run-1',
  stepId: null,
  beforeHash: null,
  afterHash: null,
  data: { poDraftCount: 14, status: 'INFEASIBLE', totalRupiah: '27612000' },
};

function link(overrides: Partial<AuditChainLink> = {}): AuditChainLink {
  const seq = overrides.seq ?? 1;
  const prevHash = overrides.prevHash ?? GENESIS_HASH;
  const base: AuditChainLink = {
    ...INPUT,
    ...overrides,
    seq,
    prevHash,
    hash: '',
  };
  return { ...base, hash: overrides.hash ?? hashChainLink(prevHash, toSignedFields(base)) };
}

describe('canonicalJson, as the chain uses it', () => {
  it('should produce the same bytes whichever order the keys are written in', () => {
    const left = canonicalJson({ seq: 1, sppgId: 'a', action: 'X' });
    const right = canonicalJson({ action: 'X', sppgId: 'a', seq: 1 });

    expect(left).toBe(right);
  });

  it('should write a bigint as a decimal string, so money never becomes a float', () => {
    expect(canonicalJson({ totalRupiah: 27_612_000n })).toBe('{"totalRupiah":"27612000"}');
  });

  it('should change when one rupiah changes', () => {
    expect(canonicalJson({ total: 27_612_000n })).not.toBe(canonicalJson({ total: 27_612_001n }));
  });
});

describe('hashChainLink', () => {
  it('should be a 64 character hex digest', () => {
    expect(link().hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('should be the same for the same event and the same predecessor', () => {
    expect(link().hash).toBe(link().hash);
  });

  it('should not depend on the order the signed fields were written in', () => {
    const signed = toSignedFields({ ...INPUT, seq: 1 });
    const reordered = {
      data: signed.data,
      traceId: signed.traceId,
      afterHash: signed.afterHash,
      beforeHash: signed.beforeHash,
      stepId: signed.stepId,
      runId: signed.runId,
      entityId: signed.entityId,
      entityType: signed.entityType,
      action: signed.action,
      actorRole: signed.actorRole,
      actorId: signed.actorId,
      actorType: signed.actorType,
      occurredAt: signed.occurredAt,
      sppgId: signed.sppgId,
      seq: signed.seq,
    };

    expect(hashChainLink(GENESIS_HASH, reordered)).toBe(hashChainLink(GENESIS_HASH, signed));
  });

  it('should change when the predecessor changes, which is what chains them', () => {
    const first = link();
    const samePayloadLaterInTheChain = link({ prevHash: first.hash, seq: 1 });

    expect(samePayloadLaterInTheChain.hash).not.toBe(first.hash);
  });

  it('should change when the sequence number changes, so two events cannot swap', () => {
    expect(link({ seq: 2 }).hash).not.toBe(link({ seq: 1 }).hash);
  });

  it('should change when one field of the payload changes', () => {
    const tampered = link({ data: { ...INPUT.data, poDraftCount: 13 } });

    expect(tampered.hash).not.toBe(link().hash);
  });

  it('should change when afterHash changes, so an entity proof cannot be swapped', () => {
    // The attack this closes: `afterHash` is the proof that the purchase order
    // behind the event was not edited. Leave it out of the signed payload and
    // someone who rewrites the order can replace its digest here and the chain
    // still verifies — the trail would then vouch for the rewritten order.
    const honest = link({ afterHash: hashEntity({ totalRupiah: 1_200_000n }) });
    const forged = link({ afterHash: hashEntity({ totalRupiah: 9_900_000n }) });

    expect(forged.hash).not.toBe(honest.hash);
  });

  it('should change when beforeHash changes', () => {
    const honest = link({ beforeHash: hashEntity({ status: 'DRAFT' }) });
    const forged = link({ beforeHash: hashEntity({ status: 'APPROVED' }) });

    expect(forged.hash).not.toBe(honest.hash);
  });

  it('should change when an entity hash is erased, which is the cheapest edit', () => {
    const named = link({ afterHash: hashEntity({ totalRupiah: 1_200_000n }) });
    const erased = link({ afterHash: null });

    expect(erased.hash).not.toBe(named.hash);
  });

  it('should keep a null entity hash in the payload rather than dropping it', () => {
    // `canonicalJson` drops `undefined` but keeps `null`, and the chain relies
    // on that: an event that never had an entity hash and an event whose hash
    // was deleted must not serialise to the same bytes.
    const payload = canonicalJson({ ...toSignedFields({ ...INPUT, seq: 1 }) });

    for (const field of ['beforeHash', 'afterHash', 'actorRole', 'traceId'] as const) {
      expect(payload).toContain(`"${field}":null`);
    }
  });

  it('should cover every column of AuditEvent that is not the row id or the hash itself', () => {
    // The guard against the next field being added to the table and quietly
    // left outside the payload. `id` and `createdAt` are outside on purpose
    // (DATA.md §1a): a surrogate key proves nothing, and the moment a row
    // landed is not the moment the action happened. `prevHash` and `hash` are
    // the formula rather than the payload.
    const signed = toSignedFields({ ...INPUT, seq: 1 });

    expect(Object.keys(signed).sort()).toEqual(
      [
        'action',
        'actorId',
        'actorRole',
        'actorType',
        'afterHash',
        'beforeHash',
        'data',
        'entityId',
        'entityType',
        'occurredAt',
        'runId',
        'seq',
        'sppgId',
        'stepId',
        'traceId',
      ].sort(),
    );
  });

  it('should change when actorRole changes, so an authority cannot be rewritten', () => {
    // The role on the `User` row is today's role. The trail is the only record
    // of the role somebody held when they acted, so it has to stand behind it.
    const supervisor = link({
      actorType: 'USER',
      actorId: 'user-1',
      actorRole: 'PENGAWAS_KEUANGAN',
    });
    const promoted = link({ actorType: 'USER', actorId: 'user-1', actorRole: 'KEPALA_SPPG' });

    expect(promoted.hash).not.toBe(supervisor.hash);
  });

  it('should change when traceId changes', () => {
    const traced = link({ traceId: 'trace-1' });
    const forged = link({ traceId: 'trace-2' });

    expect(forged.hash).not.toBe(traced.hash);
  });

  it('should change when the clock changes by one millisecond', () => {
    const tampered = link({ occurredAt: new Date(AT.getTime() + 1) });

    expect(tampered.hash).not.toBe(link().hash);
  });

  it('should be reproducible from the stored row, which is what verification does', () => {
    const stored = link();

    expect(recomputeHash(stored)).toBe(stored.hash);
  });
});

describe('GENESIS_HASH', () => {
  it('should be 64 zeroes, not an empty string', () => {
    expect(GENESIS_HASH).toBe('0'.repeat(64));
  });
});

describe('hashEntity', () => {
  it('should prove a purchase order was not edited, without copying it', () => {
    const order = { number: 'PO-DRAFT-P4-SUP-001', totalRupiah: 1_200_000n };

    expect(hashEntity(order)).toBe(
      hashEntity({ totalRupiah: order.totalRupiah, number: order.number }),
    );
    expect(hashEntity({ ...order, totalRupiah: 1_200_001n })).not.toBe(hashEntity(order));
  });
});

describe('sppgLockKey', () => {
  it('should give the same kitchen the same lock every time', () => {
    expect(sppgLockKey('sppg-1')).toBe(sppgLockKey('sppg-1'));
  });

  it('should give two kitchens different locks', () => {
    expect(sppgLockKey('sppg-1')).not.toBe(sppgLockKey('sppg-2'));
  });

  it('should stay inside a signed 64-bit integer, which is what Postgres takes', () => {
    const key = sppgLockKey('sppg-1');

    expect(key > 0n).toBe(true);
    expect(key < 2n ** 63n).toBe(true);
  });
});
