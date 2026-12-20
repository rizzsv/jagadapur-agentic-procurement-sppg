/**
 * One live agent run against a local database (T-32).
 *
 * Deliberately not in CI and not a test. A run here calls Gemini for real,
 * which costs money, needs a key, and fails for reasons that have nothing to do
 * with this code — a quota, a network, a model that answered in prose. CI
 * proves the loop against `ScriptedLlm` instead (TESTING.md §5); this script is
 * what a person runs by hand to see whether a real model can actually follow
 * the prompt.
 *
 * It skips with a clear message rather than failing when the key is absent, so
 * that running it on a machine without one tells you why instead of printing a
 * stack trace.
 *
 *   pnpm --filter @dapurjaga/api agent:smoke
 */

import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';

import { AppModule } from '../src/app.module.js';
import { parseEnv } from '../src/config/env.schema.js';
import { AgentRunService } from '../src/modules/agent/application/agent-run.service.js';
import { AuthRepository } from '../src/modules/auth/auth.repository.js';
import { isTerminalAgentEvent } from '@dapurjaga/shared';

/** How long to follow the run before giving up on it. */
const WATCH_TIMEOUT_MS = 6 * 60 * 1_000;

async function main(): Promise<number> {
  const logger = new Logger('agent:smoke');

  if (process.env.GEMINI_API_KEY === undefined || process.env.GEMINI_API_KEY === '') {
    logger.warn(
      'GEMINI_API_KEY belum diisi, jadi smoke test live dilewati. Isi .env dengan kunci Anda sendiri lalu jalankan lagi.',
    );
    return 0;
  }
  if (process.env.DATABASE_URL === undefined || process.env.DATABASE_URL === '') {
    logger.warn('DATABASE_URL belum diisi. Arahkan ke Postgres lokal yang sudah di-seed (T-23).');
    return 0;
  }

  const env = parseEnv(process.env);
  const app = await NestFactory.createApplicationContext(AppModule.forRoot(env), {
    bufferLogs: false,
  });

  try {
    const runs = app.get(AgentRunService);
    const goal = process.argv[2] ?? 'Siapkan belanja untuk 4 Januari 2027.';

    // The smoke script bypasses HTTP, so it has no token and has to name the
    // requester itself. It reads the seeded Pengawas Keuangan rather than
    // inventing an id: a run attributed to a user who does not exist would
    // write an audit event that cannot be traced back to anybody.
    const requester = await app.get(AuthRepository).findActiveUserByRole('PENGAWAS_KEUANGAN');
    if (requester === null) {
      logger.error('Tidak ada pengguna PENGAWAS_KEUANGAN aktif. Jalankan seed dulu.');
      return 1;
    }

    const started = await runs.start(
      { goal },
      { userId: requester.id, sppgId: requester.sppgId, role: requester.role },
    );
    logger.log(`Run ${started.runId} dimulai dengan tujuan: ${goal}`);

    const finished = await watch(runs, started.runId, logger);
    const detail = await runs.findOne(started.runId);

    logger.log(
      `Run selesai: status ${detail.status}, ${String(detail.toolCallCount)} panggilan tool, ${String(detail.steps.length)} langkah tercatat, model ${detail.model}.`,
    );
    for (const step of detail.steps) {
      logger.log(`  #${String(step.sequence)} ${step.type} — ${step.summary}`);
    }

    // A non-zero exit on a run that failed, so this is usable as a check before
    // a demo and not only as something to read.
    return finished && detail.status === 'COMPLETED' ? 0 : 1;
  } finally {
    await app.close();
  }
}

/** Follows the stream until the run ends or the watch times out. */
async function watch(runs: AgentRunService, runId: string, logger: Logger): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      logger.error('Run belum selesai setelah enam menit; berhenti menunggu.');
      subscription.unsubscribe();
      resolve(false);
    }, WATCH_TIMEOUT_MS);

    const subscription = runs.stream(runId).subscribe({
      next: (event) => {
        logger.log(`event ${event.event}`);
        if (isTerminalAgentEvent(event)) {
          clearTimeout(timer);
          subscription.unsubscribe();
          resolve(event.event === 'run.completed');
        }
      },
      error: () => {
        clearTimeout(timer);
        resolve(false);
      },
      complete: () => {
        clearTimeout(timer);
        resolve(true);
      },
    });
  });
}

process.exitCode = await main();
