import '@barakah/ui/styles.css';
import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { Providers } from './providers';

export const metadata: Metadata = {
  title: { default: 'Barakah Suite', template: '%s · Barakah Suite' },
  description: 'Run your business. Build financial credibility. Access ethical finance.',
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#1f6b45' };

/**
 * Reading the request headers makes every page render per request, which is what lets Next stamp this request's
 * content-security-policy nonce onto its own scripts (a prerendered page could not carry one). Do not remove it.
 */
export default async function RootLayout({ children }: { children: ReactNode }) {
  await headers();
  return (
    <html lang="en">
      <body>
        <a className="visually-hidden" href="#main">
          Skip to content
        </a>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
