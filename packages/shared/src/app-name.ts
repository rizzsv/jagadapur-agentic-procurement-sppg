/**
 * Single place to change the display name while OD-3 (DapurJaga vs JagaDapur)
 * is still open. Package names stay `@dapurjaga/*` either way, so flipping the
 * decision touches this file only.
 */
export const APP_DISPLAY_NAME = 'DapurJaga' as const;

export const APP_TAGLINE =
  'Agen AI pengadaan bahan pangan untuk dapur SPPG — setiap rupiah menunggu persetujuan manusia.';

/** Shown on every page per FRONTEND.md §6: the data is synthetic, always say so. */
export const SYNTHETIC_DATA_NOTICE = 'Data fiktif untuk demo';
