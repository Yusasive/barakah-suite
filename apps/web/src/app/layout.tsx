import '@barakah/ui/styles.css';
import type { Metadata, Viewport } from 'next';
import { ThemeScript } from '@barakah/ui';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { Providers } from './providers';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('meta');
  return {
    metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3001'),
    title: { default: 'Barakah Suite', template: '%s · Barakah Suite' },
    description: t('description'),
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
}
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#1f6b45' };

export default async function RootLayout({ children }: { children: ReactNode }) {
  // the page's script policy allows only scripts carrying this request's nonce, so the theme script needs it too
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  const locale = await getLocale();
  const t = await getTranslations('meta');
  return (
    <html lang={locale} suppressHydrationWarning>
      <head>
        <ThemeScript nonce={nonce} />
      </head>
      <body>
        <NextIntlClientProvider>
          <a className="visually-hidden" href="#main">
            {t('skip')}
          </a>
          <Providers>{children}</Providers>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
