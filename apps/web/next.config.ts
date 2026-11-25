import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

const config: NextConfig = {
  // The browser tests build into their own folder (NEXT_DIST_DIR), so they never overwrite a developer's running dev server.
  distDir: process.env.NEXT_DIST_DIR ?? '.next',
  reactStrictMode: true,
  poweredByHeader: false,
  // The shared packages are TypeScript source, compiled with the app.
  // A small self-contained server for the container image. The tracing root is the repository, so the shared packages are included.
  // Netlify (which sets NETLIFY during its build) has its own Next.js adapter and must not be given the standalone server.
  output: process.env.NETLIFY ? undefined : 'standalone',
  outputFileTracingRoot: fileURLToPath(new URL('../../', import.meta.url)),
  transpilePackages: ['@barakah/ui'],
  typedRoutes: false,
  images: {
    formats: ['image/avif', 'image/webp'],
  },
  experimental: {
    optimizePackageImports: ['@barakah/ui', 'lucide-react'],
  },
};
export default config;
