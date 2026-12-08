import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

const config: NextConfig = {
  distDir: process.env.NEXT_DIST_DIR ?? '.next',
  reactStrictMode: true,
  poweredByHeader: false,
  output: process.env.NETLIFY ? undefined : 'standalone',
  outputFileTracingRoot: fileURLToPath(new URL('../../', import.meta.url)),
  transpilePackages: ['@barakah/ui'],
  typedRoutes: false,
  images: { formats: ['image/avif', 'image/webp'] },
  experimental: { optimizePackageImports: ['@barakah/ui', 'lucide-react'] },
};
export default config;
