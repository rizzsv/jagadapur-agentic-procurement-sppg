import type { Metadata } from 'next';

import { APP_DISPLAY_NAME, APP_TAGLINE } from '@dapurjaga/shared';

export const metadata: Metadata = {
  title: APP_DISPLAY_NAME,
  description: APP_TAGLINE,
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>): React.ReactElement {
  return (
    <html lang="id">
      <body>{children}</body>
    </html>
  );
}
