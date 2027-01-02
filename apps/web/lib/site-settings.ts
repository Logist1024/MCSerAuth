import { unstable_cache } from 'next/cache';
import { cache } from 'react';
import type { SiteDisplaySettings } from '@mcserauth/shared';
import { publicApiFetch } from './server-api';

/** Used when the API is unreachable (build-time or a cold start). */
export const FALLBACK_SITE_DISPLAY: SiteDisplaySettings = {
  siteName: 'MCSerAuth 社区',
  tagline: 'Minecraft 服务器社区',
  description: 'Minecraft 服务器外置登录认证与玩家社区平台',
  footerText: 'MCSerAuth 社区 · 外置登录与玩家社区',
  announcement: null,
  contactEmail: null,
  iconUrl: null,
  customCss: null,
};

async function fetchSiteDisplay(): Promise<SiteDisplaySettings> {
  return (await publicApiFetch<SiteDisplaySettings>('/api/site')) ?? FALLBACK_SITE_DISPLAY;
}

/**
 * Cross-request cache with a short TTL. The root layout is `force-dynamic`
 * (CSP nonce), so `fetch` revalidate options are dead there — `unstable_cache`
 * is the supported layer for public data caching in that setup.
 */
const cachedSiteDisplay = unstable_cache(fetchSiteDisplay, ['site-display'], {
  revalidate: 15,
});

/** One upstream fetch per request even when the layout renders it twice. */
export const loadSiteDisplay = cache(cachedSiteDisplay);
