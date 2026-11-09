import type { NextConfig } from 'next';

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // The shared packages are TypeScript source, compiled with the app.
  transpilePackages: ['@barakah/ui'],
  typedRoutes: false,
};
export default config;
