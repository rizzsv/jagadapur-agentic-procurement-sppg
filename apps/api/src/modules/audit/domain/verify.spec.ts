import { describe, expect, it } from '@jest/globals';

import { toSignedFields, type AuditChainLink } from './event.js';
import { GENESIS_HASH, hashChainLink, hashEntity } from './hash.js';
import { verifyChain } from './verify.js';

/**
 * The four ways a trail can be tampered with (T-34, test list).
 *
 * Each of these is a thing someone with database access can actually do, and
 * each has to come back `valid: false` with the right sequence number — because
 * the demo is "change one row and watch it turn red at that row".
 */

const AT = new Date('2027-01-04T03:00:00.000Z');

/**
 * A chain of `count` well-formed events.
 *
 * `afterHashOf` lets a test build a trail whose events name the entity they
 * changed, which is what every real write does — an allocation records the
 * digest of each draft it wrote. The default is a trail without one, because
 * the actions that change no data have none.
 */
function buildChain(
  count: number,
  afterHashOf: (seq: number) => string | null = () => null,
): AuditChainLink[] {
  const events: AuditChainLink[] = [];
  let prevHash = GENESIS_HASH;

  for (let seq = 1; seq <= count; seq += 1) {
    const base: AuditChainLink = {
      seq,
      prevHash,
      hash: '',
      sppgId: 'sppg-1',
      occurredAt: new Date(AT.getTime() + seq * 1_000),
      actorType: 'AGENT',
      actorId: null,
      actorRole: null,
      action: 'AGENT_TOOL_CALLED',
      entityType: 'AgentRun',
      entityId: 'run-1',
      runId: 'run-1',
      stepId: `step-${String(seq)}`,
      beforeHash: null,
      afterHash: afterHashOf(seq),
      data: { tool: 'get_menu_plan', status: 'OK', durationMs: seq },
    };
    const hash = hashChainLink(prevHash, toSignedFields(base));
    events.push({ ...base, hash });
    prevHash = hash;
  }

  return events;
}

/**
 * Recomputes `prevHash` and `hash` down a chain whose fields were just changed.
 *
 * For tests that start from `buildChain` and then set a field on every event:
 * the events have to be legitimately re-signed before one of them is tampered
 * with, otherwise the chain would already be broken at event 1 and the test
 * would pass without proving anything.
 */
function rechain(events: readonly AuditChainLink[]): AuditChainLink[] {
  const rechained: AuditChainLink[] = [];
  let prevHash = GENESIS_HASH;

  for (const event of events) {
    const base = { ...event, prevHash };
    const hash = hashChainLink(prevHash, toSignedFields(base));
    rechained.push({ ...base, hash });
    prevHash = hash;
  }

  return rechained;
}

describe('verifyChain', () => {
  it('should accept an empty trail', () => {
    const result = verifyChain([]);

    expect(result.valid).toBe(true);
    expect(result.eventCount).toBe(0);
    expect(result.lastSeq).toBe(0);
    expect(result.lastHash).toBe(GENESIS_HASH);
  });

  it('should accept a chain that was never touched', () => {
    const events = buildChain(5);
    const result = verifyChain(events);

    expect(result.valid).toBe(true);
    expect(result.brokenAtSeq).toBeNull();
    expect(result.eventCount).toBe(5);
    expect(result.lastSeq).toBe(5);
    expect(result.lastHash).toBe(events[4]?.hash);
  });

  it("should detect one event's data being edited, and name that event", () => {
    const events = buildChain(5);
    const tampered = events.map((event, index) =>
      index === 2 ? { ...event, data: { ...event.data, status: 'GAGAL' } } : event,
    );

    const result = verifyChain(tampered);

    expect(result.valid).toBe(false);
    expect(result.brokenAtSeq).toBe(3);
    expect(result.reason).toContain('sudah diubah');
  });

  it('should detect one event being deleted', () => {
    const events = buildChain(5).filter((event) => event.seq !== 3);

    const result = verifyChain(events);

    expect(result.valid).toBe(false);
    // The third position now holds event 4: the gap is found by counting,
    // before any hash is recomputed.
    expect(result.brokenAtSeq).toBe(3);
    expect(result.reason).toContain('Nomor urut melompat');
  });

  it('should detect two events having been swapped', () => {
    const events = buildChain(5);
    const swapped = [...events];
    const third = swapped[2];
    const fourth = swapped[3];
    if (third === undefined || fourth === undefined) {
      throw new Error('chain uji terlalu pendek');
    }
    // Their contents change places; the sequence numbers stay where they are,
    // which is what a reordering in the database looks like after sorting.
    swapped[2] = { ...fourth, seq: 3 };
    swapped[3] = { ...third, seq: 4 };

    const result = verifyChain(swapped);

    expect(result.valid).toBe(false);
    expect(result.brokenAtSeq).toBe(3);
  });

  it('should detect a forged prevHash', () => {
    const events = buildChain(5);
    const forged = events.map((event, index) =>
      index === 3 ? { ...event, prevHash: GENESIS_HASH } : event,
    );

    const result = verifyChain(forged);

    expect(result.valid).toBe(false);
    expect(result.brokenAtSeq).toBe(4);
    expect(result.reason).toContain('Rantai terputus');
  });

  it('should report the first break when a row was edited and its hash recomputed', () => {
    // The hardest case: someone edits event 3 *and* fixes its own hash. The
    // chain still breaks at 4, because event 4 names the old hash.
    const events = buildChain(5);
    const third = events[2];
    if (third === undefined) {
      throw new Error('chain uji terlalu pendek');
    }
    const edited = { ...third, data: { ...third.data, status: 'GAGAL' } };
    const rehashed = { ...edited, hash: hashChainLink(edited.prevHash, toSignedFields(edited)) };

    const result = verifyChain([...events.slice(0, 2), rehashed, ...events.slice(3)]);

    expect(result.valid).toBe(false);
    expect(result.brokenAtSeq).toBe(4);
    expect(result.reason).toContain('Rantai terputus');
  });

  it('should report how far the trail was good before it broke', () => {
    const events = buildChain(5);
    const tampered = events.map((event, index) =>
      index === 3 ? { ...event, entityId: 'run-lain' } : event,
    );

    const result = verifyChain(tampered);

    expect(result.lastSeq).toBe(3);
    expect(result.lastHash).toBe(events[2]?.hash);
  });
});

/**
 * The fifth way, and the one the first four missed: editing the proof itself.
 *
 * `beforeHash` and `afterHash` are how the trail vouches for an entity it did
 * not copy. While they sat outside the signed payload, they were the one part
 * of an event that could be rewritten for free — so a purchase order could be
 * edited and its digest here quietly brought into line, and `GET /audit/verify`
 * would have answered `valid: true` over a trail that now vouched for the
 * rewrite. Each of these must break at the edited event, not at the next one:
 * the row's own hash no longer matches its own fields.
 */
describe('verifyChain, atas hash entitas', () => {
  /** A distinct, well-formed digest per event, the way a real write leaves one. */
  const draftHash = (seq: number): string => hashEntity({ number: `PO-DRAFT-${String(seq)}` });

  it('should accept a chain whose events name the entity they changed', () => {
    const result = verifyChain(buildChain(5, draftHash));

    expect(result.valid).toBe(true);
    expect(result.brokenAtSeq).toBeNull();
  });

  it("should detect one event's afterHash being swapped for another digest", () => {
    const events = buildChain(5, draftHash);
    const tampered = events.map((event, index) =>
      index === 2 ? { ...event, afterHash: hashEntity({ number: 'PO-DRAFT-PALSU' }) } : event,
    );

    const result = verifyChain(tampered);

    expect(result.valid).toBe(false);
    expect(result.brokenAtSeq).toBe(3);
    expect(result.reason).toContain('sudah diubah');
    // Good up to the event before it, which is what the panel shows.
    expect(result.lastSeq).toBe(2);
  });

  it("should detect one event's afterHash being erased to null", () => {
    const events = buildChain(5, draftHash);
    const tampered = events.map((event, index) =>
      index === 3 ? { ...event, afterHash: null } : event,
    );

    const result = verifyChain(tampered);

    expect(result.valid).toBe(false);
    expect(result.brokenAtSeq).toBe(4);
    expect(result.reason).toContain('sudah diubah');
  });

  it("should detect one event's beforeHash being filled in after the fact", () => {
    const events = buildChain(5, draftHash);
    const tampered = events.map((event, index) =>
      index === 1 ? { ...event, beforeHash: hashEntity({ status: 'DRAFT' }) } : event,
    );

    const result = verifyChain(tampered);

    expect(result.valid).toBe(false);
    expect(result.brokenAtSeq).toBe(2);
    expect(result.reason).toContain('sudah diubah');
  });

  it("should detect one event's actorRole being rewritten, and name that event", () => {
    // An approval recorded under one authority, reread under another. Nothing
    // else about the row changes, which is what makes it the quiet edit.
    const events = rechain(
      buildChain(5).map((event) => ({
        ...event,
        actorType: 'USER' as const,
        actorId: 'user-1',
        actorRole: 'PENGAWAS_KEUANGAN',
      })),
    );
    const tampered = events.map((event, index) =>
      index === 2 ? { ...event, actorRole: 'KEPALA_SPPG' } : event,
    );

    const result = verifyChain(tampered);

    expect(result.valid).toBe(false);
    expect(result.brokenAtSeq).toBe(3);
    expect(result.reason).toContain('sudah diubah');
    expect(result.lastSeq).toBe(2);
  });

  it("should detect one event's traceId being forged", () => {
    const events = rechain(
      buildChain(4).map((event) => ({ ...event, traceId: `trace-${String(event.seq)}` })),
    );
    const tampered = events.map((event, index) =>
      index === 1 ? { ...event, traceId: 'trace-yang-lain' } : event,
    );

    const result = verifyChain(tampered);

    expect(result.valid).toBe(false);
    expect(result.brokenAtSeq).toBe(2);
    expect(result.reason).toContain('sudah diubah');
  });

  it('should still break at the next event when the edit was rehashed', () => {
    // The same hard case as above, now for an entity hash: edit `afterHash`
    // *and* recompute the row's own hash, and event 4 still names the old one.
    const events = buildChain(5, draftHash);
    const third = events[2];
    if (third === undefined) {
      throw new Error('chain uji terlalu pendek');
    }
    const edited = { ...third, afterHash: hashEntity({ number: 'PO-DRAFT-PALSU' }) };
    const rehashed = { ...edited, hash: hashChainLink(edited.prevHash, toSignedFields(edited)) };

    const result = verifyChain([...events.slice(0, 2), rehashed, ...events.slice(3)]);

    expect(result.valid).toBe(false);
    expect(result.brokenAtSeq).toBe(4);
    expect(result.reason).toContain('Rantai terputus');
  });
});
