import '@barakah/ui/styles.css';
import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { Providers } from './providers';

export const metadata: Metadata = {
  title: { default: 'Barakah Suite', template: '%s · Barakah Suite' },
  description: 'Run your business. Build financial credibility. Access ethical finance.',
  manifest: '/manifest.webmanifest',
  icons: { icon: '/icon-192.png', apple: '/icon-192.png' },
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
        <script src="/theme-init.js" nonce={nonce} />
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
