import { APP_DISPLAY_NAME, SYNTHETIC_DATA_NOTICE } from '@dapurjaga/shared';

import { Badge } from '@/components/ui/badge';

/**
 * Header for every page. The synthetic-data label is required on all of them
 * (FRONTEND.md §6), so it lives here rather than being repeated per route.
 */
export function AppHeader() {
  return (
    <header className="border-b border-border">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
        <div>
          <p className="text-base font-semibold">{APP_DISPLAY_NAME}</p>
          <p className="text-sm text-muted-foreground">Pengadaan bahan pangan dapur SPPG</p>
        </div>
        <Badge variant="warn">{SYNTHETIC_DATA_NOTICE}</Badge>
      </div>
    </header>
  );
}
