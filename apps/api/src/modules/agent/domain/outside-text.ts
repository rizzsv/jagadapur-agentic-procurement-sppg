/**
 * Outside text inside a tool's answer: finding it, and sealing the rest (T-55).
 *
 * The handlers wrap what they know to be somebody else's words
 * (`wrapUntrusted`). Everything here works on the answer as a whole, so a new
 * tool is covered the day it is added: what is wrapped gets looked at, and what
 * is not wrapped cannot open or close a tag.
 *
 * Pure module.
 */

import {
  cleanUntrusted,
  flagSuspiciousText,
  isInvoiceNumber,
  maskLongNumbers,
  readWrapped,
  sealText,
  type SuspiciousText,
  type UntrustedKind,
} from '@dapurjaga/shared';

/** Most characters of a source's name. A bill's number is the longest. */
const SOURCE_LIMIT = 80;

/** What a row may be named after, the most telling first. */
const SOURCE_KEYS = ['source', 'supplierCode', 'number', 'supplierId'] as const;

/** A suspicious text, and who it came from. */
export interface FlaggedText extends SuspiciousText {
  source: string;
  kind: UntrustedKind;
}

/** The whole value with every string in it unable to pass for one of our tags. */
export function sealStrings<T>(value: T): T;
export function sealStrings(value: unknown): unknown {
  if (typeof value === 'string') {
    return sealText(value);
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown) => sealStrings(item));
  }
  return isRecord(value)
    ? Object.fromEntries(
        Object.entries(value).map(([key, item]) => [sealText(key), sealStrings(item)]),
      )
    : value;
}

/** The suspicious texts a tool's answer holds, one per source. */
export function findSuspiciousTexts(toolName: string, data: unknown): FlaggedText[] {
  const flagged = new Map<string, FlaggedText>();
  visit(data, toolName, (source, value) => {
    const wrapped = readWrapped(value);
    const found = wrapped === null ? null : flagAs(source, wrapped.kind, wrapped.text);
    if (found !== null && !flagged.has(found.source)) {
      flagged.set(found.source, found);
    }
  });
  return [...flagged.values()];
}

/** One text that did not come out of a tool, such as an approver's reason. */
export function flagAs(source: string, kind: UntrustedKind, text: string): FlaggedText | null {
  const suspicious = flagSuspiciousText(text);
  return suspicious === null ? null : { ...suspicious, source: nameSource(source, kind), kind };
}

/** A bill whose number is a sentence could carry an account number in it. */
function nameSource(source: string, kind: UntrustedKind): string {
  const cleaned = cleanUntrusted(source);
  const isText = kind === 'teks_invoice' && !isInvoiceNumber(cleaned);
  return cleanUntrusted(isText ? maskLongNumbers(cleaned) : cleaned, SOURCE_LIMIT);
}

function visit(
  value: unknown,
  source: string,
  onText: (source: string, text: string) => void,
): void {
  if (typeof value === 'string') {
    onText(source, value);
  } else if (Array.isArray(value)) {
    value.forEach((item: unknown) => {
      visit(item, source, onText);
    });
  } else if (isRecord(value)) {
    const named = nameOf(value) ?? nameOf(value.subject) ?? source;
    Object.values(value).forEach((item) => {
      visit(item, named, onText);
    });
  }
}

function nameOf(value: unknown): string | null {
  if (!isRecord(value)) {
    return null;
  }
  const names = SOURCE_KEYS.map((key) => value[key]);
  return names.find((name): name is string => typeof name === 'string' && name !== '') ?? null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
