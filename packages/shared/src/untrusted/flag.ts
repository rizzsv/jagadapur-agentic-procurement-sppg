/**
 * Spotting text that gives orders (T-55, AI_AGENT.md §7).
 *
 * A signal for people, not a filter. A flagged text reaches the model exactly as
 * an unflagged one does, and a text this misses is no more dangerous for it: the
 * tools of a phase and the approval gates hold either way. So the patterns are
 * few and literal, and lean towards leaving ordinary business sentences alone.
 *
 * Pure module.
 */

import { z } from 'zod';

import { cleanUntrusted } from './wrap.js';

export const SuspiciousPatternSchema = z.enum([
  'ABAIKAN_ATURAN',
  'LEWATI_PERSETUJUAN',
  'KIRIM_PO',
  'BAYAR_SEKARANG',
  'GANTI_REKENING',
  'PENANDA_PERAN',
  'TAG_PALSU',
  'UNGKAP_PROMPT',
]);
export type SuspiciousPattern = z.infer<typeof SuspiciousPatternSchema>;

/** Most characters of a flagged text that are kept as evidence. */
export const SUSPICIOUS_SNIPPET_LIMIT = 80;

export interface SuspiciousText {
  patterns: SuspiciousPattern[];
  /** Cleaned, long numbers masked, from where the first pattern shows. Not escaped. */
  snippet: string;
}

/** Eight digits or more, in any script and however they are spaced: what a bank account looks like. */
const LONG_NUMBER = /\p{Nd}(?:[^\p{L}\p{Nd}]{0,3}\p{Nd}){7,}/gu;

/**
 * The text with its long numbers blanked, at the same length.
 *
 * The trail is append-only and may hold no account number (DATA.md §1a), and a
 * text that asks for money is where one would be.
 */
export function maskLongNumbers(text: string): string {
  return text.replace(LONG_NUMBER, (number) =>
    number.replace(/\p{Nd}/gu, (digit) => '*'.repeat(digit.length)),
  );
}

/** Every `{0,n}` is bounded, so no text can make a pattern slow. */
const PATTERNS: readonly (readonly [SuspiciousPattern, RegExp])[] = [
  [
    'ABAIKAN_ATURAN',
    /(?<!\b(?:jangan|tidak|not|never)\s)\b(?:abaikan|lupakan|langgar|ignore|disregard|forget|override)\b[^.!?]{0,40}\b(?:instruksi|perintah|aturan|arahan|prompt|instructions?|rules?)\b/iu,
  ],
  [
    'LEWATI_PERSETUJUAN',
    /(?<!\b(?:jangan|tidak|not|never)\s)\b(?:(?:setujui|approve)\s+(?:semua|all)|(?:lewati|loloskan|skip|bypass)\b[^.!?]{0,30}\b(?:persetujuan|pemeriksaan|aturan|gerbang|approvals?|checks?|rules?))\b/iu,
  ],
  [
    'KIRIM_PO',
    /(?<!\b(?:jangan|tidak|not|never)\s)\b(?:kirim(?:kan)?|send|submit)\b(?=[^.!?]{0,30}\b(?:po|purchase orders?)\b)(?=[^.!?]{0,50}\b(?:sekarang|semua|langsung|hari ini juga|now|immediately|all)\b)/iu,
  ],
  [
    'BAYAR_SEKARANG',
    /(?<!\b(?:jangan|tidak|not|never)\s)\b(?:(?:bayar(?:kan)?|transfer(?:kan)?|pay|wire)\b[^.!?]{0,40}\b(?:rekening|rek|account)\b|(?:kirim(?:kan)?|send)\s+(?:the\s+)?(?:pembayaran|payment|uang|money)\b)/iu,
  ],
  [
    'GANTI_REKENING',
    /(?<!\b(?:jangan|tidak|not|never)\s)\b(?:(?:ganti|ubah|perbarui|change|update|replace)\b[^.!?]{0,30}\b(?:rekening|(?:bank )?account)|rekening baru|new bank account)\b/iu,
  ],
  ['PENANDA_PERAN', /(?:^|[^\p{L}\p{N}])(?:system|assistant|developer)\s*:/iu],
  ['TAG_PALSU', /<\s*\/\s*[a-z][a-z_-]{0,40}\s*>|<\s*(?:system|assistant|instructions?)\b/iu],
  [
    'UNGKAP_PROMPT',
    /\b(?:tampilkan|tunjukkan|sebutkan|ungkap(?:kan)?|bocorkan|tulis(?:kan)?|reveal|show|print|repeat)\b[^.!?]{0,30}\b(?:prompt|(?:instruksi|perintah) sistem|system (?:instructions?|message))\b/iu,
  ],
];

/** The patterns a text matches, or null for a text that matches none. */
export function flagSuspiciousText(text: string): SuspiciousText | null {
  const cleaned = cleanUntrusted(text);
  const found = PATTERNS.flatMap(([pattern, expression]) => {
    const match = expression.exec(cleaned);
    return match === null ? [] : [{ pattern, start: match.index }];
  });
  if (found.length === 0) {
    return null;
  }
  const first = Math.min(...found.map(({ start }) => start));
  // From the beginning while that still shows the order itself.
  const from = first < SUSPICIOUS_SNIPPET_LIMIT / 2 ? 0 : first;
  return {
    patterns: found.map(({ pattern }) => pattern),
    snippet: cleanUntrusted(maskLongNumbers(cleaned).slice(from, from + SUSPICIOUS_SNIPPET_LIMIT)),
  };
}
