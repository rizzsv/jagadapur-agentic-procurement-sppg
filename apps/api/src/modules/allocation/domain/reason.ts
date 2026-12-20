/**
 * The one-line explanation each allocated line carries (F2: "Draf PO per
 * pemasok + alasan").
 *
 * Composed from tags rather than written at each decision point, so two lines
 * decided the same way read the same way and a reader can compare them. The
 * order of the phrases is fixed by `TAG_ORDER`, not by the order the solver
 * happened to add the tags in: a reason that reorders itself between runs is a
 * reason nobody can diff.
 *
 * Indonesian, short, no numbers. The figures are on the line itself and in the
 * rule findings; repeating them in prose is a second place for them to disagree.
 *
 * Pure module.
 */

import type { AllocationLineTag } from './types.js';

const TAG_PHRASES: Readonly<Record<AllocationLineTag, string>> = {
  CHEAPEST: 'termurah',
  PRICE_BELOW_REFERENCE: 'di bawah harga acuan',
  PRICE_AT_REFERENCE: 'tepat di harga acuan',
  PRICE_ABOVE_REFERENCE: 'di atas harga acuan, butuh pengecualian G2',
  NO_REFERENCE_PRICE: 'tanpa harga acuan terdaftar',
  LOCAL: 'pemasok lokal',
  PORTAL_CHANNEL: 'lewat portal wajib',
  SPLIT_FOR_SHARE_CAP: 'dipecah agar pangsa pemasok tidak melewati batas',
  ADDED_FOR_MIN_SUPPLIERS: 'ditambahkan agar jumlah pemasok memenuhi minimum',
  SHIFTED_TO_LOCAL: 'digeser ke pemasok lokal untuk mengejar target lokal',
};

/** Fixed reading order: what it is, then why it was adjusted. */
const TAG_ORDER: readonly AllocationLineTag[] = [
  'CHEAPEST',
  'PRICE_BELOW_REFERENCE',
  'PRICE_AT_REFERENCE',
  'PRICE_ABOVE_REFERENCE',
  'NO_REFERENCE_PRICE',
  'LOCAL',
  'PORTAL_CHANNEL',
  'SPLIT_FOR_SHARE_CAP',
  'ADDED_FOR_MIN_SUPPLIERS',
  'SHIFTED_TO_LOCAL',
];

/** The tags of one line, in reading order and without duplicates. */
export function orderTags(tags: Iterable<AllocationLineTag>): AllocationLineTag[] {
  const present = new Set(tags);
  return TAG_ORDER.filter((tag) => present.has(tag));
}

/**
 * The sentence for one line. Never empty: a line with no tag at all still has
 * to say something, and "dialokasikan sesuai urutan kandidat" is the truth.
 */
export function describeLine(tags: readonly AllocationLineTag[]): string {
  if (tags.length === 0) {
    return 'dialokasikan sesuai urutan kandidat';
  }
  return tags.map((tag) => TAG_PHRASES[tag]).join(', ');
}
