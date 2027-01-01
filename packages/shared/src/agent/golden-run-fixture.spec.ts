import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { AgentEventSchema, type AgentEvent } from './events.js';
import {
  GOLDEN_EVENT_INTERVAL_MS,
  GOLDEN_RUN_ID,
  GOLDEN_RUN_STARTED_AT,
  normaliseGoldenEvents,
  parseGoldenRunFixture,
} from './golden-run-fixture.js';

/**
 * Read off disk rather than imported, so the test fails with a readable
 * message when the file is missing or is not JSON — `import` of a broken JSON
 * file fails at module load, before any test name has been printed.
 *
 * Resolved from the working directory and not from `import.meta.url`: this
 * package builds to CommonJS, where `import.meta` is a compile error, and a
 * test that cannot be built is a test that proves nothing. Vitest runs with the
 * package root as its working directory.
 */
const FIXTURE_PATH = resolve(process.cwd(), 'fixtures/agent-run-golden.events.json');

function readFixture(): unknown {
  return JSON.parse(readFileSync(FIXTURE_PATH, 'utf8'));
}

const PLAN_EVENT: AgentEvent = {
  event: 'plan.created',
  runId: 'cmxvjtgo70021952v2f7m2bl6',
  at: '2026-05-05T05:05:05.000Z',
  promptVersion: 'v12',
  plan: { steps: [{ id: 's1', tujuan: 'Baca menu', tool: 'get_menu_plan' }] },
};

describe('fixture agent-run-golden.events.json', () => {
  it('should still match the event schema', () => {
    // The whole reason the file exists: it is the contract T-35 is built on.
    // If a field is renamed in `events.ts`, this fails here rather than in a
    // panel that silently stops rendering a step.
    expect(() => parseGoldenRunFixture(readFixture())).not.toThrow();
  });

  it('should start with the plan and end where the run actually stopped', () => {
    // Since T-38 the golden run ends at a gate, not at a summary: the last
    // frame is `approval.requested` and the run is `WAITING_APPROVAL`. That is
    // deliberately *not* a terminal event — the panel keeps the stream open to
    // receive `approval.decided` — so a fixture that ended with `run.completed`
    // would now be describing a run that sent purchase orders unapproved.
    const frames = parseGoldenRunFixture(readFixture());

    expect(frames[0]?.data.event).toBe('plan.created');
    expect(['run.completed', 'run.failed', 'run.stopped', 'approval.requested']).toContain(
      frames[frames.length - 1]?.data.event,
    );
  });

  it('should carry the normalised run id and timestamps on every frame', () => {
    // A file that still held the real run's cuid and wall-clock stamps would
    // produce a diff on every run, and a diff that always changes is a diff
    // nobody reads.
    const frames = parseGoldenRunFixture(readFixture());

    for (const [index, frame] of frames.entries()) {
      expect(frame.data.runId).toBe(GOLDEN_RUN_ID);
      expect(frame.data.at).toBe(
        new Date(
          Date.parse(GOLDEN_RUN_STARTED_AT) + index * GOLDEN_EVENT_INTERVAL_MS,
        ).toISOString(),
      );
    }
  });

  it('should name each frame the same as the event inside it', () => {
    for (const frame of parseGoldenRunFixture(readFixture())) {
      expect(frame.event).toBe(frame.data.event);
    }
  });

  it('should run every tool step as a started/completed pair', () => {
    // The panel pairs them to show a spinner. A `step.completed` with no
    // `step.started` before it would leave a row that never appeared.
    const frames = parseGoldenRunFixture(readFixture());
    const started = new Set<number>();

    for (const frame of frames) {
      if (frame.data.event === 'step.started') {
        started.add(frame.data.sequence);
      }
      if (frame.data.event === 'step.completed') {
        expect(started.has(frame.data.sequence)).toBe(true);
      }
    }
  });
});

describe('normaliseGoldenEvents', () => {
  it('should replace the run id and stamp events one second apart', () => {
    const [first, second] = normaliseGoldenEvents([PLAN_EVENT, { ...PLAN_EVENT, at: 'x' }]);

    expect(first?.data.runId).toBe(GOLDEN_RUN_ID);
    expect(first?.data.at).toBe(GOLDEN_RUN_STARTED_AT);
    expect(second?.data.at).toBe('2027-01-03T17:00:01.000Z');
  });

  it('should zero the duration of a completed step', () => {
    const completed: AgentEvent = {
      event: 'step.completed',
      runId: 'apa-saja',
      at: '2026-05-05T05:05:05.000Z',
      sequence: 1,
      toolName: 'get_menu_plan',
      ok: true,
      summary: 'get_menu_plan selesai',
      errorCode: null,
      durationMs: 1_234,
    };

    const [frame] = normaliseGoldenEvents([completed]);

    expect(frame?.data).toMatchObject({ durationMs: 0 });
  });

  it('should leave everything the panel reads untouched', () => {
    const [frame] = normaliseGoldenEvents([PLAN_EVENT]);

    expect(frame?.data).toMatchObject({
      event: 'plan.created',
      promptVersion: 'v12',
      plan: { steps: [{ id: 's1', tujuan: 'Baca menu', tool: 'get_menu_plan' }] },
    });
  });

  it('should produce frames that validate as events', () => {
    for (const frame of normaliseGoldenEvents([PLAN_EVENT])) {
      expect(() => AgentEventSchema.parse(frame.data)).not.toThrow();
    }
  });
});
