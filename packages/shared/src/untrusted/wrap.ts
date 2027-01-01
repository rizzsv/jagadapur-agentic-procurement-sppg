/**
 * Text from outside this system, made safe to hand to the model (T-55,
 * AI_AGENT.md §7).
 *
 * One helper for every path: suppliers, bills, deliveries, portals, the
 * marketplace, and the reasons people type. What it returns is data inside a
 * fixed tag, and nothing in the text can close that tag.
 *
 * Wrapping is the second line of defence. The first is the list of tools a phase
 * declares, which no text can change.
 *
 * Pure module.
 */

import { z } from 'zod';

/** Where a text came from, which is also the tag it travels in. */
export const UntrustedKindSchema = z.enum([
  'supplier_note',
  'alasan_penolak',
  'catatan_penerimaan',
  'teks_invoice',
  'jawaban_portal',
  'teks_katalog',
]);
export type UntrustedKind = z.infer<typeof UntrustedKindSchema>;

const DEFAULT_LIMIT = 500;

/** Most characters of each kind, escapes included, before it is cut. */
export const UNTRUSTED_TEXT_LIMITS: Readonly<Record<UntrustedKind, number>> = {
  supplier_note: DEFAULT_LIMIT,
  alasan_penolak: DEFAULT_LIMIT,
  catatan_penerimaan: DEFAULT_LIMIT,
  teks_invoice: DEFAULT_LIMIT,
  jawaban_portal: DEFAULT_LIMIT,
  teks_katalog: DEFAULT_LIMIT,
};

/** What a cut text ends with, so nobody takes it for the whole of it. */
export const TRUNCATION_MARK = '…[dipotong]';

/** Line breaks and tabs: a space, so the words around them stay apart. */
const BREAKS = /[\t\n\v\f\r\u0085\u2028\u2029]+/gu;
/**
 * What a reader cannot see: control and format characters (bidi overrides, BOM),
 * everything Unicode says to ignore (zero-width, tag characters), and halves of
 * surrogate pairs.
 */
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Cs}\p{Default_Ignorable_Code_Point}]/gu;
/** An escape the cut went through, which would read as half a character. */
const SPLIT_ESCAPE = /&[a-z]{0,3}$/u;

/**
 * The text as a person would read it: one form per letter, nothing invisible.
 *
 * Not escaped, so it is for people and the audit trail, never for the model.
 * Cut when `limit` is given.
 */
export function cleanUntrusted(text: string, limit = Number.POSITIVE_INFINITY): string {
  const visible = text.normalize('NFKC').replace(BREAKS, ' ').replace(INVISIBLE, '');
  // Again, because letters an invisible character kept apart may now combine.
  return cut(visible.normalize('NFKC').trim(), limit);
}

/** The same with `&`, `<` and `>` escaped, for a name inside another sentence. */
export function escapeUntrusted(text: string): string {
  return escapeMarkup(cleanUntrusted(text));
}

/** An opening bracket in any of its forms, or a character nobody can see. */
const UNSEALED = /[<\uFF1C\uFE64]|(?!\n)[\p{Cc}\p{Cf}\p{Cs}\p{Default_Ignorable_Code_Point}]/u;

/**
 * Any sentence on its way to the model, unable to open or close a tag.
 *
 * What is already wrapped, and what holds no bracket, comes back untouched.
 */
export function sealText(text: string): string {
  return !UNSEALED.test(text) || readWrapped(text) !== null ? text : escapeUntrusted(text);
}

/** The text inside its tag, or null when there is nothing to read in it. */
export function wrapUntrusted(kind: UntrustedKind, text: string | null | undefined): string | null {
  const escaped = escapeUntrusted(text ?? '');
  return escaped === ''
    ? null
    : `<${kind}>${cutEscaped(escaped, UNTRUSTED_TEXT_LIMITS[kind])}</${kind}>`;
}

const WRAPPED = new RegExp(`^<(${UntrustedKindSchema.options.join('|')})>([^<>]*)</\\1>$`, 'u');

/** What `wrapUntrusted` made, read back; null for any other value. */
export function readWrapped(value: string): { kind: UntrustedKind; text: string } | null {
  const match = WRAPPED.exec(value);
  const kind = UntrustedKindSchema.safeParse(match?.[1]);
  return kind.success ? { kind: kind.data, text: unescapeMarkup(match?.[2] ?? '') } : null;
}

/** A wrapped text cut further, with its tag still closed. */
export function shortenWrapped(wrapped: string, limit: number): string {
  const match = WRAPPED.exec(wrapped);
  const [, kind, escaped] = match ?? [];
  return kind === undefined || escaped === undefined
    ? wrapped
    : `<${kind}>${cutEscaped(escaped, limit)}</${kind}>`;
}

function escapeMarkup(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function unescapeMarkup(text: string): string {
  return text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
}

function cut(text: string, limit: number): string {
  return text.length <= limit
    ? text
    : // Half a surrogate pair is no character at all.
      `${text.slice(0, limit).replace(/\p{Cs}$/u, '')}${TRUNCATION_MARK}`;
}

function cutEscaped(text: string, limit: number): string {
  return text.length <= limit
    ? text
    : `${text
        .slice(0, limit)
        .replace(/\p{Cs}$/u, '')
        .replace(SPLIT_ESCAPE, '')}${TRUNCATION_MARK}`;
}
