export const APP_URL = (process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3001').replace(
  /\/$/,
  '',
);
export const API_URL = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000').replace(
  /\/$/,
  '',
);
/** The site's own address, for the sitemap and canonical links. */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3002').replace(
  /\/$/,
  '',
);
