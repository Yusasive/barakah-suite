import '@barakah/ui/styles.css';
import type { Metadata, Viewport } from 'next';
import { ThemeScript } from '@barakah/ui';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { Providers } from './providers';

/**
 * The console has no setting for its own public address, and a preview image needs an absolute one, so it is read from the
 * request (the page is rendered per request anyway). Staff-only and not indexed, so a preview is only for a pasted link.
 */
export async function generateMetadata(): Promise<Metadata> {
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host');
  const proto = h.get('x-forwarded-proto') ?? 'https';
  let base: URL | undefined;
  try {
    base = host ? new URL(`${proto}://${host}`) : undefined;
  } catch {
    base = undefined;
  }
  return {
    ...(base ? { metadataBase: base } : {}),
    title: { default: 'Barakah Admin', template: '%s · Barakah Admin' },
    description: 'The platform console for Barakah Suite staff.',
    robots: { index: false, follow: false },
    twitter: { card: 'summary_large_image' },
    icons: {
      icon: [
        { url: '/favicon.ico', sizes: '48x48' },
        { url: '/favicon.svg', type: 'image/svg+xml' },
      ],
      apple: '/apple-touch-icon.png',
    },
  };
}
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#231f20' };

/** Reading the request headers makes every page render per request, so Next can stamp this request's CSP nonce on its scripts. */
export default async function RootLayout({ children }: { children: ReactNode }) {
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    <html lang="en" data-app="admin" suppressHydrationWarning>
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
