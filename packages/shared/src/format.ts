/**
 * Display formatting shared by web and API error messages.
 *
 * UI text is Indonesian (CLEAN_CODE.md §2); money arrives as a bigint string and
 * is never parsed with parseFloat (FRONTEND.md §3.3); times are stored UTC and
 * shown in WIB (DATA.md §1).
 */

import { parseRupiah, serializeQuantity } from './money.js';

export const WIB_TIME_ZONE = 'Asia/Jakarta';

const RUPIAH_FORMATTER = new Intl.NumberFormat('id-ID', {
  style: 'decimal',
  useGrouping: true,
  maximumFractionDigits: 0,
});

/**
 * Renders rupiah as `Rp27.612.000`.
 * Accepts the bigint itself or the string the API sends, so a caller never has
 * to convert money to a number to display it.
 */
export function formatRupiah(value: bigint | string): string {
  const amount = typeof value === 'string' ? parseRupiah(value) : value;
  const negative = amount < 0n;
  const magnitude = negative ? -amount : amount;
  return `${negative ? '-' : ''}Rp${RUPIAH_FORMATTER.format(magnitude)}`;
}

/** Renders basis points as a percentage: `2200` is `22%`, `23` is `0,23%`. */
export function formatBasisPoints(value: bigint | string): string {
  const points = BigInt(value);
  const fraction = (points % 100n).toString().padStart(2, '0').replace(/0+$/, '');
  return `${RUPIAH_FORMATTER.format(points / 100n)}${fraction === '' ? '' : `,${fraction}`}%`;
}

/** Renders a quantity with its unit, e.g. `12,345 kg`. */
export function formatQuantity(milli: bigint, unit: string): string {
  const [whole = '0', fraction = '000'] = serializeQuantity(milli).split('.');
  const trimmed = fraction.replace(/0+$/, '');
  const groupedWhole = RUPIAH_FORMATTER.format(BigInt(whole));
  const number = trimmed.length > 0 ? `${groupedWhole},${trimmed}` : groupedWhole;
  return `${number} ${unit}`;
}

const WIB_DATE_TIME = new Intl.DateTimeFormat('id-ID', {
  timeZone: WIB_TIME_ZONE,
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const WIB_DATE = new Intl.DateTimeFormat('id-ID', {
  timeZone: WIB_TIME_ZONE,
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});

/** Renders a UTC instant as WIB, e.g. `17 Des 2026, 19.30 WIB`. */
export function formatWib(value: Date | string): string {
  const instant = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(instant.getTime())) {
    throw new TypeError('Tanggal tidak sah');
  }
  return `${WIB_DATE_TIME.format(instant)} WIB`;
}

/** Date only, for period labels: `17 Des 2026`. */
export function formatWibDate(value: Date | string): string {
  const instant = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(instant.getTime())) {
    throw new TypeError('Tanggal tidak sah');
  }
  return WIB_DATE.format(instant);
}

/**
 * First 8 characters of a payload hash, for the approval card's fingerprint
 * badge (FRONTEND.md §5.5). Display only: comparison always uses the full hash.
 */
export function formatShortHash(payloadHash: string): string {
  return payloadHash.slice(0, 8);
}
