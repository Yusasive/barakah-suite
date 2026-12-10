import '@barakah/ui/styles.css';
import './partners.css';
import { ThemeScript } from '@barakah/ui';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { Providers } from './providers';

export const metadata: Metadata = {
  title: { default: 'Barakah Partner Hub', template: '%s · Barakah Partner Hub' },
  description: 'Connect Businesses. Create Value. Grow Together — Barakah Suite Partner Hub.',
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: '48x48' },
      { url: '/favicon.svg', type: 'image/svg+xml' },
    ],
  },
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#0b4a3e' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-app="partners" suppressHydrationWarning>
      <head>
        <ThemeScript />
      </head>
      <body>
        <a className="visually-hidden" href="#main">
          Skip to content
        </a>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
