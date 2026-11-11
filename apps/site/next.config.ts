import type { NextConfig } from 'next';

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ['@barakah/ui'],
  typedRoutes: false,
};
export default config;
