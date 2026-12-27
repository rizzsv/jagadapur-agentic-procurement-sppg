import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { AgentEvent, AgentRunStatus } from '@dapurjaga/shared';

import { AgentEventBus } from '../infrastructure/agent-event.bus.js';
import type { AgentRunRepository } from '../infrastructure/agent-run.repository.js';

import type { AgentResumeService } from './agent-resume.service.js';
import { RunStreamService, WAITING_STREAM_MS } from './run-stream.service.js';

const RUN = 'run-1';

function build(status: AgentRunStatus | null) {
  const row = {
    status,
    phase: 'SOURCE',
    toolCallCount: 7,
    stoppedReason: 'Aturan gagal.',
    errorCode: 'RULE_FAILED',
    finishedAt: new Date('2027-01-04T03:00:00.000Z'),
  };
  const ensureResumed = jest.fn(async () => Promise.resolve());
  const bus = new AgentEventBus(() => undefined);
  const service = new RunStreamService(
    {
      findStreamState: async () => Promise.resolve(row.status === null ? null : row),
    } as unknown as AgentRunRepository,
    bus,
    { ensureResumed, isDriving: () => false } as unknown as AgentResumeService,
  );
  const watch = async () => {
    const seen: AgentEvent[] = [];
    const panel = { seen, ended: false, close: (): void => undefined };
    const subscription = (await service.open(RUN)).subscribe({
      next: (event) => seen.push(event),
      complete: () => {
        panel.ended = true;
      },
    });
    panel.close = () => {
      subscription.unsubscribe();
    };
    return panel;
  };
  return { row, bus, ensureResumed, watch };
}

function stepStarted(): AgentEvent {
  return {
    event: 'step.started',
    runId: RUN,
    at: '2027-01-04T03:00:00.000Z',
    sequence: 1,
    toolName: 'get_menu_plan',
    planStepId: null,
  };
}

describe('RunStreamService', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('answers 404 for a run that does not exist', async () => {
    await expect(build(null).watch()).rejects.toMatchObject({ status: 404 });
  });

  it.each([
    ['COMPLETED', 'run.completed'],
    ['FAILED', 'run.failed'],
    ['STOPPED', 'run.stopped'],
    ['EXPIRED', 'run.stopped'],
  ] as const)('closes at once for a run that ended before a restart: %s', async (status, event) => {
    const panel = await build(status).watch();

    expect(panel.seen.map((item) => item.event)).toEqual([event]);
    expect(panel.ended).toBe(true);
  });

  it('closes while a run waits on a person, and stays closed for a client that reconnects', async () => {
    const { bus, watch } = build('WAITING_APPROVAL');
    bus.emit(stepStarted());
    const panel = await watch();

    await jest.advanceTimersByTimeAsync(WAITING_STREAM_MS - 10_000);
    expect(panel.ended).toBe(false);
    await jest.advanceTimersByTimeAsync(15_000);
    expect(panel.ended).toBe(true);

    const again = await watch();
    expect(again.ended).toBe(true);
    // It still learns what happened so far.
    expect(again.seen).toHaveLength(1);
  });

  it('stays open for a run that is working, however quiet', async () => {
    const panel = await build('RUNNING').watch();

    await jest.advanceTimersByTimeAsync(2 * WAITING_STREAM_MS);

    expect(panel.ended).toBe(false);
    panel.close();
  });

  it('keeps asking for the run to be carried on while open, and stops when closed', async () => {
    const { ensureResumed, watch } = build('WAITING_APPROVAL');
    const panel = await watch();
    await jest.advanceTimersByTimeAsync(10_000);
    expect(ensureResumed).toHaveBeenCalledTimes(3);

    panel.close();
    await jest.advanceTimersByTimeAsync(60_000);
    expect(ensureResumed).toHaveBeenCalledTimes(3);
  });
});
