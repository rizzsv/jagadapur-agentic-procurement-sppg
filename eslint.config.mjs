// @ts-check
import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';
import importX from 'eslint-plugin-import-x';
import prettierConfig from 'eslint-config-prettier/flat';
import globals from 'globals';

/**
 * Flat config for the whole workspace.
 *
 * Two rules here are load-bearing for the architecture, not style:
 *  - `no-restricted-imports` keeps `domain/` free of NestJS, Prisma and SDKs
 *    (ARCHITECTURE.md §1 and §3: domain is pure, no I/O).
 *  - `import-x/no-restricted-paths` keeps dependencies pointing inward only.
 *
 * `eslint-plugin-import-x` stands in for `eslint-plugin-import`, which does not
 * support ESLint 10 yet. Same rules, `import-x/` prefix. See PLAN.md A-1.
 */
export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/.next/**',
      '**/coverage/**',
      '**/node_modules/**',
      '**/*.config.js',
      'apps/api/prisma/migrations/**',
      'apps/web/src/components/ui/**',
    ],
  },

  eslint.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,

  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
      globals: { ...globals.node },
    },
    plugins: { 'import-x': importX },
    rules: {
      // CLEAN_CODE.md §1: no `any`, no silent escape hatches.
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unsafe-assignment': 'error',
      '@typescript-eslint/no-unsafe-member-access': 'error',
      '@typescript-eslint/no-unsafe-call': 'error',
      '@typescript-eslint/no-unsafe-return': 'error',
      '@typescript-eslint/no-unsafe-argument': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/consistent-type-imports': ['error', { prefer: 'type-imports' }],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],

      // CLEAN_CODE.md §7: Logger, never console.
      'no-console': 'error',

      // CLEAN_CODE.md §4: never swallow an error.
      'no-empty': ['error', { allowEmptyCatch: false }],

      // CLEAN_CODE.md §3: early return, shallow nesting, small surface.
      'max-depth': ['error', 3],
      'max-params': ['error', 3],
      eqeqeq: ['error', 'always'],
      'no-restricted-syntax': [
        'error',
        {
          selector: 'TSEnumDeclaration',
          message: 'Use a union type or a Zod enum from @dapurjaga/shared instead of a TS enum.',
        },
      ],
      'import-x/no-cycle': 'error',
      'import-x/no-self-import': 'error',
    },
  },

  // Domain stays pure: no framework, no ORM, no SDK, no clock, no randomness.
  {
    files: ['**/domain/**/*.ts', 'packages/shared/src/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@nestjs/*', '@prisma/*', 'prisma', 'next', 'react', '@google/genai'],
              message:
                'Domain and shared code must stay pure (ARCHITECTURE.md §3). Move I/O to infrastructure.',
            },
          ],
        },
      ],
      // A pure function may format a Date it was handed; it may not read the
      // clock itself (CLEAN_CODE.md §3). Inject a clock instead.
      'no-restricted-properties': [
        'error',
        { object: 'Date', property: 'now', message: 'Inject a clock instead (CLEAN_CODE.md §3).' },
        { object: 'Math', property: 'random', message: 'Inject a seeded RNG instead.' },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: 'TSEnumDeclaration',
          message: 'Use a union type or a Zod enum from @dapurjaga/shared instead of a TS enum.',
        },
        {
          selector: 'NewExpression[callee.name="Date"][arguments.length=0]',
          message: 'new Date() reads the clock. Inject a clock instead (CLEAN_CODE.md §3).',
        },
      ],
    },
  },

  // Dependencies point inward only (ARCHITECTURE.md §3).
  {
    files: ['apps/api/src/**/*.ts'],
    rules: {
      'import-x/no-restricted-paths': [
        'error',
        {
          zones: [
            {
              target: './apps/api/src/**/domain',
              from: './apps/api/src/modules/*/!(domain)',
              message: 'domain must not import from the layers above it.',
            },
          ],
        },
      ],
    },
  },

  // A NestJS module is a declaration, not a class with behaviour: it is empty
  // by design and its decorator carries the meaning.
  {
    files: ['**/*.module.ts'],
    rules: {
      '@typescript-eslint/no-extraneous-class': 'off',
    },
  },

  // Tests may reach for fixtures and fake clocks that production code may not.
  {
    files: ['**/*.spec.ts', '**/*.test.ts', '**/test/**/*.ts'],
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'off',
      'no-restricted-properties': 'off',
      'no-restricted-syntax': 'off',
      'max-params': 'off',
    },
  },

  // Config files and scripts run outside the type-checked program.
  {
    files: ['**/*.config.{ts,mts,mjs}', '**/scripts/**/*.{ts,mjs}', 'eslint.config.mjs'],
    extends: [tseslint.configs.disableTypeChecked],
    rules: {
      'no-console': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
    },
  },

  prettierConfig,
);
