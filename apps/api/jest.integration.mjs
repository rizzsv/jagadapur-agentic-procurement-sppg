/**
 * The integration lane (TESTING.md).
 *
 * Separate from `jest.config.mjs` because these tests need a real Postgres and
 * the unit tests must stay runnable without one. The file suffix is the split:
 * `*.int-spec.ts` here, `*.spec.ts` there, and neither regex matches the other.
 *
 * `maxWorkers: 1` is load bearing. Every test in this lane truncates and
 * re-seeds one database; two workers would wipe each other's fixtures and the
 * failures would look like flakes. Concurrency *inside* a test — which is the
 * point of the RFQ race test — is unaffected.
 *
 * @type {import('jest').Config}
 */
export default {
  rootDir: 'src',
  testEnvironment: 'node',
  testRegex: '.*\\.int-spec\\.ts$',
  extensionsToTreatAsEsm: ['.ts'],
  moduleFileExtensions: ['js', 'json', 'ts'],
  moduleNameMapper: {
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
  transform: {
    '^.+\\.ts$': ['ts-jest', { useESM: true, tsconfig: '<rootDir>/../tsconfig.spec.json' }],
  },
  maxWorkers: 1,
  // A cold container plus Prisma's first connection is slower than the
  // five-second default, and a timeout here reads as a bug that is not one.
  testTimeout: 30_000,
};
