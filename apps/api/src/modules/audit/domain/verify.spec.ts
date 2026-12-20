import { describe, expect, it } from '@jest/globals';

import { toSignedFields, type AuditChainLink } from './event.js';
import { GENESIS_HASH, hashChainLink } from './hash.js';
import { verifyChain } from './verify.js';

/**
 * The four ways a trail can be tampered with (T-34, test list).
 *
 * Each of these is a thing someone with database access can actually do, and
 * each has to come back `valid: false` with the right sequence number — because
 * the demo is "change one row and watch it turn red at that row".
 */

const AT = new Date('2027-01-04T03:00:00.000Z');

/** A chain of `count` well-formed events. */
function buildChain(count: number): AuditChainLink[] {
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
      afterHash: null,
      data: { tool: 'get_menu_plan', status: 'OK', durationMs: seq },
    };
    const hash = hashChainLink(prevHash, toSignedFields(base));
    events.push({ ...base, hash });
    prevHash = hash;
  }

  return events;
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
