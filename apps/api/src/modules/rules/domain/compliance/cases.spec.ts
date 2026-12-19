/**
 * Every JSON case in `__fixtures__/cases/` (T-29 decision 8, T-30).
 *
 * One table-driven test over whatever is in the folder, so a new case is a new
 * file and no TypeScript changes. Three things it deliberately does:
 *
 *  - **Validates before running.** A malformed case fails with a Zod message
 *    naming the field, not with a confusing assertion about results.
 *  - **Fails when the folder is empty**, rather than reporting a green suite
 *    that ran nothing.
 *  - **Reads the files sorted**, so the test output is the same order on every
 *    machine.
 *
 * `expected` is compared as the complete, ordered list of findings for the
 * rules it names — so a case about R4 is not broken by R1 also reporting on the
 * same line, but a case cannot pass by matching one of three R4 findings
 * either.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from '@jest/globals';

import {
  ComplianceCaseSchema,
  toComplianceInput,
  toRuleParams,
  type ExpectedResult,
} from './__fixtures__/case-schema.js';
import { evaluateCompliance } from './evaluate.js';

const CASES_DIRECTORY = join(dirname(fileURLToPath(import.meta.url)), '__fixtures__', 'cases');

function listCaseFiles(): string[] {
  return readdirSync(CASES_DIRECTORY)
    .filter((file) => file.endsWith('.json'))
    .sort();
}

/** The comparable shape: what `expected` states, and nothing else. */
function toComparable(result: {
  rule: string;
  outcome: string;
  code: string;
  excepted: boolean;
  subject: Record<string, string | undefined>;
}): Record<string, unknown> {
  return {
    rule: result.rule,
    outcome: result.outcome,
    code: result.code,
    excepted: result.excepted,
  };
}

function expectedComparable(expected: ExpectedResult): Record<string, unknown> {
  return {
    rule: expected.rule,
    outcome: expected.outcome,
    code: expected.code,
    excepted: expected.excepted,
  };
}

describe('kasus aturan JSON', () => {
  const files = listCaseFiles();

  it('should find at least one case file when the fixtures folder is read', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it.each(files)('%s', (file) => {
    const raw: unknown = JSON.parse(readFileSync(join(CASES_DIRECTORY, file), 'utf8'));
    const parsed = ComplianceCaseSchema.parse(raw);

    const results = evaluateCompliance(toComplianceInput(parsed), toRuleParams(parsed));

    const rulesUnderTest = new Set(parsed.expected.map((expected) => expected.rule));
    const actual = results
      .filter((result) => rulesUnderTest.has(result.rule))
      .map((result) => toComparable(result));

    expect(actual).toStrictEqual(parsed.expected.map((expected) => expectedComparable(expected)));

    // Where a case names a subject, the finding must be about that subject.
    for (const expected of parsed.expected) {
      if (expected.subject === undefined) {
        continue;
      }
      const match = results.find(
        (result) => result.rule === expected.rule && result.code === expected.code,
      );
      expect(match?.subject).toMatchObject(expected.subject);
    }
  });

  it('should name every case file after the rule it covers when the folder is listed', () => {
    for (const file of files) {
      const raw: unknown = JSON.parse(readFileSync(join(CASES_DIRECTORY, file), 'utf8'));
      const parsed = ComplianceCaseSchema.parse(raw);
      expect(file.startsWith(`${parsed.rule}-`)).toBe(true);
    }
  });
});
