import { describe, expect, it, jest } from '@jest/globals';

import type { OutboxDispatcher } from './outbox.dispatcher.js';
import { OutboxWorker, SWEEP_INTERVAL_MS } from './outbox.worker.js';

/** A dispatcher whose passes end when the test says so. */
function controlled() {
  const passes: { signal: AbortSignal; finish: () => void }[] = [];
  const dispatcher = {
    dispatchPending: (signal: AbortSignal) =>
      new Promise<void>((resolve) => {
        passes.push({ signal, finish: resolve });
      }),
  } as unknown as OutboxDispatcher;
  return { worker: new OutboxWorker(dispatcher), passes };
}

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe('OutboxWorker', () => {
  it('menjalankan satu putaran pada satu waktu, dan mengulang sekali kalau dipicu di tengahnya', async () => {
    const { worker, passes } = controlled();

    worker.trigger();
    worker.trigger();
    worker.trigger();
    expect(passes).toHaveLength(1);

    passes[0]?.finish();
    await settle();
    expect(passes).toHaveLength(2);
    passes[1]?.finish();
    await settle();
    expect(passes).toHaveLength(2);
  });

  it('menyapu saat mulai dan secara berkala, lalu berhenti saat shutdown', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate'] });
    try {
      const { worker, passes } = controlled();
      worker.onApplicationBootstrap();
      expect(passes).toHaveLength(1);
      passes[0]?.finish();
      await settle();

      jest.advanceTimersByTime(SWEEP_INTERVAL_MS);
      expect(passes).toHaveLength(2);

      let stopped = false;
      const stopping = worker.onModuleDestroy().then(() => {
        stopped = true;
      });
      await settle();
      // The message in hand is finished first; the rest are told not to start.
      expect(stopped).toBe(false);
      expect(passes[1]?.signal.aborted).toBe(true);
      passes[1]?.finish();
      await stopping;

      jest.advanceTimersByTime(SWEEP_INTERVAL_MS * 3);
      worker.trigger();
      expect(passes).toHaveLength(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('tetap hidup sesudah satu putaran gagal', async () => {
    const dispatchPending = jest.fn(() => Promise.reject(new Error('DB mati.')));
    const worker = new OutboxWorker({ dispatchPending } as unknown as OutboxDispatcher);

    worker.trigger();
    await settle();
    worker.trigger();
    await settle();

    expect(dispatchPending).toHaveBeenCalledTimes(2);
  });
});
