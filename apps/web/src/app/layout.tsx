import '@barakah/ui/styles.css';
import type { Metadata, Viewport } from 'next';
import { ThemeScript } from '@barakah/ui';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { Providers } from './providers';

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3001'),
  title: { default: 'Barakah Suite', template: '%s · Barakah Suite' },
  description: 'Run your business. Build financial credibility. Access ethical finance.',
  manifest: '/manifest.webmanifest',
  twitter: { card: 'summary_large_image' },
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: '48x48' },
      { url: '/favicon.svg', type: 'image/svg+xml' },
    ],
    apple: '/apple-touch-icon.png',
  },
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#1f6b45' };

/**
 * Reading the request headers makes every page render per request, which is what lets Next stamp this request's
 * content-security-policy nonce onto its own scripts (a prerendered page could not carry one). Do not remove it.
 */
export default async function RootLayout({ children }: { children: ReactNode }) {
  // the page's script policy allows only scripts carrying this request's nonce, so the theme script needs it too
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <ThemeScript nonce={nonce} />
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
