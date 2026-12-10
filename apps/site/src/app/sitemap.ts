import type { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/config';

const PAGES = ['', '/features', '/pricing', '/contact', '/developers', '/funding-terms'];

export default function sitemap(): MetadataRoute.Sitemap {
  return PAGES.map((p) => ({ url: `${SITE_URL}${p}` }));
}
