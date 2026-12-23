import type { Metadata, Viewport } from 'next';

import { APP_DISPLAY_NAME, APP_TAGLINE } from '@dapurjaga/shared';

import { AppHeader } from '@/components/layout/app-header';
import { AppShell } from '@/components/layout/app-shell';

import './globals.css';

export const metadata: Metadata = {
  title: APP_DISPLAY_NAME,
  description: APP_TAGLINE,
};

export const viewport: Viewport = {
  // Approval cards are used on a phone at 360 px (NFR-7).
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>): React.ReactElement {
  return (
    <html lang="id">
      <body className="min-h-dvh antialiased">
        <AppHeader />
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
