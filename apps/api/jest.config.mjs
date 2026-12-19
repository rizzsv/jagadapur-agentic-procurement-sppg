/**
 * NestJS 12 is ESM-only, so the API is an ESM package and Jest runs through
 * ts-jest's ESM preset. ts-jest compiles with tsc rather than esbuild, which
 * matters: `emitDecoratorMetadata` is what makes Nest's DI resolvable in tests.
 *
 * @type {import('jest').Config}
 */
export default {
  rootDir: 'src',
  testEnvironment: 'node',
  testRegex: '.*\\.spec\\.ts$',
  extensionsToTreatAsEsm: ['.ts'],
  moduleFileExtensions: ['js', 'json', 'ts'],
  // NodeNext source imports carry a .js suffix that resolves to the .ts file.
  moduleNameMapper: {
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
  transform: {
    '^.+\\.ts$': ['ts-jest', { useESM: true, tsconfig: '<rootDir>/../tsconfig.spec.json' }],
  },
  collectCoverageFrom: [
    '**/*.ts',
    '!**/*.spec.ts',
    // The integration lane and its fixtures have their own config; counting
    // them here would measure coverage of test code.
    '!**/*.int-spec.ts',
    '!test/**',
    '!main.ts',
    '!**/*.module.ts',
  ],
  coverageDirectory: '../coverage',
  // TESTING.md §1: domain logic carries the weight, so it carries the threshold.
  coverageThreshold: {
    global: { lines: 80, functions: 80, branches: 70, statements: 80 },
  },
};
