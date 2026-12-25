/**
 * One real agent run against a local database (T-32, fixed in KAN-21).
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
 * **It lives under `src/` and runs compiled.** It used to be
 * `tsx scripts/agent-smoke.ts`, and it had never once run: `tsx` does not emit
 * `emitDecoratorMetadata`, so Nest could not resolve a single constructor and
 * the process died on `AuditService` before reaching a model. `nest build`
 * already emits the metadata and already copies the generated Prisma client, so
 * the simplest fix was to let it compile this file too (TESTING.md §5).
 *
 *   pnpm --filter @dapurjaga/api agent:smoke
 *
 * `AGENT_MODE` picks who answers for the model. `manual` and `replay` need no
 * key and cost nothing, and are held to the same finish line (KAN-43).
 *
 * `DEMO_AS_OF` fixes the day, and with it what the run buys (KAN-45). The first
 * line printed says which day that was.
 */

import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { isTerminalAgentEvent, type AgentRunDetail, type AgentStepDetail } from '@dapurjaga/shared';

import { AppModule } from '../app.module.js';
import { DemoClock } from '../config/demo-clock.js';
import { parseEnv } from '../config/env.schema.js';
import { AgentHistoryReader } from '../modules/agent/application/agent-history.reader.js';
import { AgentRunService } from '../modules/agent/application/agent-run.service.js';
import {
  describeCompliance,
  readSourcingProgress,
} from '../modules/agent/domain/sourcing-progress.js';
import { AuthRepository } from '../modules/auth/auth.repository.js';

import { describeCost } from './smoke-cost.js';
import { judgeSmoke } from './smoke-verdict.js';

/** How long to follow the run before giving up on it. */
const WATCH_TIMEOUT_MS = 6 * 60 * 1_000;

/**
 * How the watch ended, which is not the same as how the run ended.
 *
 * Stopping at a gate is the one success: G1 is where this checkpoint's agent is
 * supposed to end up. A run that closed itself is not (`smoke-verdict.ts`).
 */
type WatchResult = 'GATE_OPENED' | 'ENDED' | 'TIMEOUT';

async function main(): Promise<number> {
  const logger = new Logger('agent:smoke');

  if (process.env.DATABASE_URL === undefined || process.env.DATABASE_URL === '') {
    logger.warn('DATABASE_URL belum diisi. Arahkan ke Postgres lokal yang sudah di-seed (T-23).');
    return 0;
  }

  const env = parseEnv(process.env);
  logger.log(new DemoClock(env.DEMO_AS_OF).describe());
  logger.log(`Mode: ${env.AGENT_MODE}.`);
  if (env.AGENT_MODE === 'live' && env.GEMINI_API_KEY === undefined) {
    logger.warn(
      'GEMINI_API_KEY belum diisi, jadi smoke test live dilewati. Isi .env dengan kunci Anda sendiri, atau jalankan dengan AGENT_MODE=manual.',
    );
    return 0;
  }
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

    const startedAt = Date.now();
    const started = await runs.start(
      { goal },
      { userId: requester.id, sppgId: requester.sppgId, role: requester.role },
    );
    logger.log(`Run ${started.runId} dimulai dengan tujuan: ${goal}`);

    const watched = await watch(runs, started.runId, logger);
    const elapsedMs = Date.now() - startedAt;

    // A run nobody is driving any more must not be left saying `RUNNING`.
    // The watch gives up at six minutes; the orchestrator's own limit should
    // have ended the run a minute before that, so reaching here means
    // something is genuinely wedged (KAN-21 decision 5).
    if (watched === 'TIMEOUT') {
      const stopped = await runs.stop(
        started.runId,
        'Smoke test berhenti menunggu setelah enam menit; run dihentikan dari luar loop.',
      );
      logger.warn(stopped ? 'Run dihentikan sebagai STOPPED.' : 'Run sudah selesai sendiri.');
    }

    const detail = await runs.findOne(started.runId);
    const steps = await app.get(AgentHistoryReader).findSteps(started.runId);

    report({ detail, steps: steps.steps, elapsedMs }, logger);

    // A non-zero exit on a run that did not get where it should, so this is
    // usable as a check before a demo and not only as something to read.
    const verdict = judgeSmoke({
      status: detail.status,
      gateOpened: watched === 'GATE_OPENED',
      stoppedReason: detail.stoppedReason,
    });
    if (verdict.exitCode === 0) {
      logger.log(verdict.message);
    } else {
      logger.error(verdict.message);
    }
    return verdict.exitCode;
  } finally {
    await app.close();
  }
}

/**
 * What the run did, step by step.
 *
 * Per step: the tool, how long it took, and the reason it failed when it did.
 * The run's own `errorMessage` now carries the provider's sentence, which is
 * the one line that was missing when the first live run died on a bare
 * `INVALID_REQUEST` (KAN-21 decision 4).
 */
function report(
  run: { detail: AgentRunDetail; steps: readonly AgentStepDetail[]; elapsedMs: number },
  logger: Logger,
): void {
  const { detail, steps, elapsedMs } = run;
  logger.log(
    `Run selesai: mode ${detail.mode}, status ${detail.status}, ${String(detail.toolCallCount)} panggilan tool, ${String(detail.steps.length)} langkah tercatat, model ${detail.model}, prompt ${detail.promptVersion}.`,
  );
  logger.log(`Total dari mulai sampai berhenti: ${seconds(elapsedMs)}.`);

  for (const step of steps) {
    const tool = step.toolName ?? '—';
    const took = step.durationMs === null ? 'durasi tidak tercatat' : seconds(step.durationMs);
    // A tool call's own time says nothing about the turn that asked for it.
    const thinking =
      step.type === 'TOOL_CALL' && step.modelDurationMs !== null
        ? `, giliran model ${seconds(step.modelDurationMs)}`
        : '';
    const failure = step.ok ? '' : ` [${step.errorCode ?? 'GAGAL'}]`;
    logger.log(
      `  #${String(step.sequence)} ${step.type} ${tool} (${took}${thinking}) ${step.model ?? 'tanpa model'}${failure}`,
    );
    logger.log(`      ${tokensOf(step)}`);
    logger.log(`      ${step.summary}`);
    if (step.errorMessage !== null) {
      logger.log(`      ${step.errorMessage}`);
    }
  }

  logger.log(`Langkah paling lambat: ${slowest(steps)}.`);
  for (const line of describeCost(steps)) {
    logger.log(line);
  }

  // Read back off the stored steps with the orchestrator's own reader, so this
  // is the state the run was judged by and not a second opinion about it.
  const sourcing = readSourcingProgress(steps.map((step) => ({ ...step, isError: !step.ok })));
  logger.log(describeCompliance(sourcing));
  logger.log(`Putaran perbaikan: ${String(sourcing.repairRounds)}.`);

  if (detail.errorMessage !== null) {
    logger.error(`Alasan gagal: ${detail.errorCode ?? 'RUN_FAILED'} — ${detail.errorMessage}`);
  }
  if (detail.stoppedReason !== null) {
    logger.warn(`Alasan berhenti: ${detail.errorCode ?? 'tanpa kode'} — ${detail.stoppedReason}`);
  }
}

function seconds(ms: number): string {
  return `${(ms / 1_000).toFixed(1)} detik`;
}

/**
 * What one turn cost in tokens, thinking included.
 *
 * The thinking count is the point of printing any of this: the live run spent
 * 163 detik producing 318 tokens of answer, and only the thinking count says
 * where the rest of the time went (KAN-21 decision 4).
 */
function tokensOf(step: AgentStepDetail): string {
  if (step.promptTokens === null && step.responseTokens === null && step.thoughtTokens === null) {
    return 'token tidak dilaporkan';
  }
  return [
    `masuk ${count(step.promptTokens)}`,
    `keluar ${count(step.responseTokens)}`,
    `berpikir ${count(step.thoughtTokens)}`,
  ].join(', ');
}

function count(value: number | null): string {
  return value === null ? '—' : value.toLocaleString('id-ID');
}

/** The turn worth looking at first when a run misses its five minutes. */
function slowest(steps: readonly AgentStepDetail[]): string {
  let worst: AgentStepDetail | null = null;
  for (const step of steps) {
    if (step.durationMs !== null && (worst === null || step.durationMs > (worst.durationMs ?? 0))) {
      worst = step;
    }
  }
  if (worst === null) {
    return 'tidak ada durasi yang tercatat';
  }
  return `#${String(worst.sequence)} ${worst.type} ${worst.toolName ?? '—'} (${seconds(worst.durationMs ?? 0)}, berpikir ${count(worst.thoughtTokens)} token)`;
}

/** Follows the stream until the run ends, pauses at a gate, or the watch times out. */
async function watch(runs: AgentRunService, runId: string, logger: Logger): Promise<WatchResult> {
  return new Promise<WatchResult>((resolve) => {
    const timer = setTimeout(() => {
      logger.error('Run belum selesai setelah enam menit; berhenti menunggu.');
      subscription.unsubscribe();
      resolve('TIMEOUT');
    }, WATCH_TIMEOUT_MS);

    const finish = (result: WatchResult): void => {
      clearTimeout(timer);
      subscription.unsubscribe();
      resolve(result);
    };

    const subscription = runs.stream(runId).subscribe({
      next: (event) => {
        logger.log(`event ${event.event}`);
        // Not a terminal event, on purpose: a gate is an open question, and the
        // stream stays open so the panel can carry the run on after a decision
        // (T-38). For this script it is the finish line.
        if (event.event === 'approval.requested') {
          logger.log(`Gerbang ${event.gate} terbuka: ${event.summary}`);
          finish('GATE_OPENED');
          return;
        }
        if (isTerminalAgentEvent(event)) {
          finish('ENDED');
        }
      },
      error: () => {
        clearTimeout(timer);
        resolve('ENDED');
      },
      complete: () => {
        clearTimeout(timer);
        resolve('ENDED');
      },
    });
  });
}

/**
 * The last line of defence, so a database that is not there reads as a
 * sentence rather than as a Prisma stack trace. Everything inside the run is
 * already reported by `report`; this is for the things that happen before one
 * exists — no seed, no Postgres, a bad connection string.
 */
process.exitCode = await main().catch((error: unknown) => {
  new Logger('agent:smoke').error(
    `Smoke test berhenti sebelum run berjalan: ${error instanceof Error ? error.message : String(error)}`,
  );
  return 1;
});
