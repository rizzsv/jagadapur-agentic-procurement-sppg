import { describe, expect, it } from '@jest/globals';
import { firstValueFrom, toArray } from 'rxjs';
import type { AgentEvent } from '@dapurjaga/shared';

import { AgentEventBus } from './agent-event.bus.js';

/**
 * The stream behind `GET /agent-runs/:id/stream` (BACKEND.md §4).
 *
 * The test that matters is the late subscriber: `POST /agent-runs` answers
 * before the run starts working, so the panel always connects after the first
 * events have been published. If those were lost, "the plan is shown before the
 * first tool" would be false in the only situation that occurs in practice.
 */

const RUN = 'run-1';

function planCreated(runId = RUN): AgentEvent {
  return {
    event: 'plan.created',
    runId,
    at: '2027-01-03T03:00:00.000Z',
    promptVersion: 'v1',
    plan: { steps: [{ id: 's1', tujuan: 'Lihat menu', tool: 'get_menu_plan' }] },
  };
}

function stepStarted(sequence: number): AgentEvent {
  return {
    event: 'step.started',
    runId: RUN,
    at: '2027-01-03T03:00:01.000Z',
    sequence,
    toolName: 'get_menu_plan',
    planStepId: 's1',
  };
}

function stepCompleted(sequence: number): AgentEvent {
  return {
    event: 'step.completed',
    runId: RUN,
    at: '2027-01-03T03:00:02.000Z',
    sequence,
    toolName: 'get_menu_plan',
    ok: true,
    summary: 'get_menu_plan selesai',
    errorCode: null,
    durationMs: 120,
  };
}

function runCompleted(): AgentEvent {
  return {
    event: 'run.completed',
    runId: RUN,
    at: '2027-01-03T03:05:00.000Z',
    status: 'COMPLETED',
    phase: 'SOURCE',
    toolCallCount: 7,
    summary: 'Alokasi: FEASIBLE.',
  };
}

function runStopped(): AgentEvent {
  return {
    event: 'run.stopped',
    runId: RUN,
    at: '2027-01-03T03:05:00.000Z',
    reason: 'Batas 40 pemanggilan tool tercapai; run dihentikan sebelum panggilan berikutnya.',
    toolCallCount: 40,
  };
}

/** A bus whose retention timer never fires, so no test holds the process. */
function buildBus(): AgentEventBus {
  return new AgentEventBus(() => undefined);
}

describe('AgentEventBus', () => {
  it('mengirim urutan event satu run yang sukses', async () => {
    const bus = buildBus();
    const collected = firstValueFrom(bus.stream(RUN).pipe(toArray()));

    bus.emit(planCreated());
    bus.emit(stepStarted(1));
    bus.emit(stepCompleted(1));
    bus.emit(runCompleted());

    await expect(collected).resolves.toEqual([
      planCreated(),
      stepStarted(1),
      stepCompleted(1),
      runCompleted(),
    ]);
  });

  it('memutar ulang event yang sudah lewat untuk pelanggan yang telat', async () => {
    const bus = buildBus();
    // The panel's real timeline: the run already planned and ran a tool before
    // the browser opened the stream.
    bus.emit(planCreated());
    bus.emit(stepStarted(1));

    const collected = firstValueFrom(bus.stream(RUN).pipe(toArray()));
    bus.emit(stepCompleted(1));
    bus.emit(runCompleted());

    const events = await collected;
    expect(events.map((event) => event.event)).toEqual([
      'plan.created',
      'step.started',
      'step.completed',
      'run.completed',
    ]);
  });

  it('menutup stream saat run berhenti karena batas', async () => {
    const bus = buildBus();
    const collected = firstValueFrom(bus.stream(RUN).pipe(toArray()));

    bus.emit(planCreated());
    bus.emit(runStopped());

    const events = await collected;
    expect(events.at(-1)?.event).toBe('run.stopped');
    expect(events).toHaveLength(2);
  });

  it('memisahkan stream antar run', async () => {
    const bus = buildBus();
    const other = firstValueFrom(bus.stream('run-2').pipe(toArray()));

    bus.emit(planCreated(RUN));
    bus.emit({ ...planCreated('run-2'), promptVersion: 'v1' });
    bus.emit({ ...runCompleted(), runId: 'run-2' } as AgentEvent);

    const events = await other;
    expect(events.every((event) => event.runId === 'run-2')).toBe(true);
  });

  it('menolak event yang bentuknya tidak sesuai kontrak', () => {
    const bus = buildBus();
    // Validated on the way out because the only consumer is somebody else's
    // code: a field renamed here should fail a test here, not a panel in a demo.
    expect(() =>
      bus.emit({ event: 'step.completed', runId: RUN, at: 'bukan waktu' } as unknown as AgentEvent),
    ).toThrow();
  });
});
