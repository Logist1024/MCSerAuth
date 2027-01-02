import type { MetadataRoute } from 'next';
import { siteBaseUrl } from '@/lib/site-url';

// Without this the route prerenders at build time, baking the build machine's
// env into robots.txt; APP_URL must resolve per runtime instead (P1-11).
export const dynamic = 'force-dynamic';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: ['/admin', '/console', '/textures', '/notifications'],
      },
    ],
    sitemap: `${siteBaseUrl()}/sitemap.xml`,
  };
}
