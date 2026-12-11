import { MetadataRoute } from 'next';

/**
 * Only non-page endpoints belong in `disallow`.
 *
 * Every page that used to be listed here is already protected by its own
 * `noindex` metadata (account, downloads, admin, affiliates/dashboard). A
 * Disallow makes that tag unreadable, so Search Console reports
 * "Blocked by robots.txt" for URLs linked in the site navigation -- /account
 * and /downloads are linked from every page -- and the issue can never clear.
 *
 * Keep a page out of the index with `robots: { index: false }` in its metadata,
 * not by disallowing it.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/api/'],
    },
    sitemap: 'https://nexuscut.io/sitemap.xml',
  };
}
