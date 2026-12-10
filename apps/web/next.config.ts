import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

const config: NextConfig = {
  // The browser tests build into their own folder (NEXT_DIST_DIR), so they never overwrite a developer's running dev server.
  distDir: process.env.NEXT_DIST_DIR ?? '.next',
  reactStrictMode: true,
  poweredByHeader: false,
  output: process.env.NETLIFY ? undefined : 'standalone',
  outputFileTracingRoot: fileURLToPath(new URL('../../', import.meta.url)),
  transpilePackages: ['@barakah/ui'],
  typedRoutes: false,
  images: {
    formats: ['image/avif', 'image/webp'],
  },
  // Banking moved out of Accounting into its own module; old links and bookmarks still arrive.
  async redirects() {
    return [
      { source: '/accounting/banking', destination: '/banking/accounts', permanent: true },
      {
        source: '/accounting/banking/:path*',
        destination: '/banking/accounts/:path*',
        permanent: true,
      },
      { source: '/accounting/pos-transactions', destination: '/banking/pos', permanent: true },
      {
        source: '/accounting/virtual-bank-account',
        destination: '/banking/virtual-account',
        permanent: true,
      },
      {
        source: '/accounting/suppliers-bank',
        destination: '/accounting/suppliers',
        permanent: true,
      },
    ];
  },
  experimental: {
    optimizePackageImports: ['@barakah/ui', 'lucide-react'],
  },
};
export default withNextIntl(config);
