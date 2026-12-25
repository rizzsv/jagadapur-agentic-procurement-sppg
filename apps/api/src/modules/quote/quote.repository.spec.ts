import { describe, expect, it, jest } from '@jest/globals';

import type { PrismaService } from '../../prisma/prisma.service.js';

import { recordingAudit } from '../audit/test-doubles.js';
import { QuoteRepository } from './quote.repository.js';

/**
 * How `claimRfq` reads a refused write.
 *
 * This exists because the first version checked `instanceof` against the
 * `PrismaClientKnownRequestError` of the published package, while the
 * generated client throws one from its own bundled copy of the runtime. The
 * check compiled and passed every test that used a fake — because no fake ever
 * raised a real one — and then matched nothing against Postgres, which is the
 * rate limit silently not working. So the fakes here raise what Prisma raises:
 * an error carrying `code`, not an instance of any particular class.
 */

interface ThrownError {
  code?: string;
  name?: string;
}

function repositoryThatThrows(error: unknown): QuoteRepository {
  const prisma = {
    $transaction: jest.fn(async () => {
      await Promise.resolve();
      throw error;
    }),
  } as unknown as PrismaService;
  return new QuoteRepository(prisma, recordingAudit().service);
}

const request = {
  sppgId: 'sppg-1',
  supplierId: 'supplier-1',
  periodId: 'period-1',
  calendarDate: '2026-12-19',
  agentRunId: null,
  supplierCode: 'SUP-001',
  askedAt: new Date('2026-12-19T03:00:00.000Z'),
  occurredAt: new Date('2026-12-19T03:00:00.000Z'),
  items: [{ ingredientId: 'ingredient-1', unit: 'KG' as const }],
};

describe('QuoteRepository.claimRfq', () => {
  it('should report the day as taken when Postgres refuses the duplicate', async () => {
    // Shaped like Prisma's error, not an instance of its class: that mismatch
    // is exactly what this guards against.
    const error: ThrownError = { name: 'PrismaClientKnownRequestError', code: 'P2002' };

    await expect(repositoryThatThrows(error).claimRfq(request)).resolves.toBeNull();
  });

  it('should report the day as taken even for an error class it has never seen', async () => {
    class SomeOtherRuntimeError extends Error {
      public readonly code = 'P2002';
    }

    await expect(
      repositoryThatThrows(new SomeOtherRuntimeError('duplicate key value')).claimRfq(request),
    ).resolves.toBeNull();
  });

  it('should rethrow a different Prisma error instead of calling it a rate limit', async () => {
    // A foreign-key violation means the request named a row that does not
    // exist. Swallowing it as "already asked today" would hide a real bug and
    // tell the agent the supplier was contacted.
    const error: ThrownError = { name: 'PrismaClientKnownRequestError', code: 'P2003' };

    await expect(repositoryThatThrows(error).claimRfq(request)).rejects.toBe(error);
  });

  it('should rethrow anything that carries no error code', async () => {
    const error = new Error('connection terminated unexpectedly');

    await expect(repositoryThatThrows(error).claimRfq(request)).rejects.toBe(error);
  });

  it('should rethrow a thrown string without reading a property off it', async () => {
    await expect(repositoryThatThrows('P2002').claimRfq(request)).rejects.toBe('P2002');
  });
});
