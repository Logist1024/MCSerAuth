/**
 * Absolute site origin for server-side metadata routes (sitemap / robots).
 *
 * Reads the runtime server env first: `APP_URL` is injected per-container by
 * compose/entrypoint, while `NEXT_PUBLIC_*` values are inlined by
 * `next build` and cannot be changed at runtime (P1-11). Dev keeps the
 * NEXT_PUBLIC fallback.
 */
export function siteBaseUrl(): string {
  const raw = process.env.APP_URL ?? process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000';
  const trimmed = raw.trim().replace(/\/+$/, '');
  return trimmed === '' ? 'http://localhost:3000' : trimmed;
}
