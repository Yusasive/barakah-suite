import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // The shared packages are TypeScript source, compiled with the app.
  // A small self-contained server for the container image. The tracing root is the repository, so the shared packages are included.
  output: 'standalone',
  outputFileTracingRoot: fileURLToPath(new URL('../../', import.meta.url)),
  transpilePackages: ['@barakah/ui'],
  typedRoutes: false,
};
export default config;
