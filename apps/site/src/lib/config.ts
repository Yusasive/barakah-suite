/** Where the product and the API live. The public values are baked into the build. */
export const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3001';
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000';
/** The site's own address, for the sitemap and canonical links. */
export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3002';

/** Same wording wherever funding is mentioned (PRD WEB-006 and FAP-010). Wording to be confirmed by the Client. */
export const FINANCING_DISCLOSURE =
  'Barakah Suite does not guarantee financing. Any decision to lend or invest is made by the finance provider.';
