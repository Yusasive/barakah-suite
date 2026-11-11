import '@barakah/ui/styles.css';
import './site.css';
import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { SiteFooter } from '@/components/site-footer';
import { SiteHeader } from '@/components/site-header';
import { SITE_URL } from '@/lib/config';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: 'Barakah Suite: run your business, build financial credibility',
    template: '%s · Barakah Suite',
  },
  description:
    'Accounting, stock, staff and zakah for Nigerian small businesses, with records good enough to take to a finance provider.',
  openGraph: { siteName: 'Barakah Suite', type: 'website', locale: 'en_NG' },
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#1f6b45' };

/** Reading the headers makes each page render per request, which lets Next stamp this request's CSP nonce on its scripts. */
export default async function RootLayout({ children }: { children: ReactNode }) {
  await headers();
  return (
    <html lang="en">
      <body>
        <a className="visually-hidden" href="#main">
          Skip to content
        </a>
        <SiteHeader />
        <main id="main">{children}</main>
        <SiteFooter />
      </body>
    </html>
  );
}
