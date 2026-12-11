import type { Metadata } from 'next';

/**
 * Checkout confirmation page - reached only with an ?item_id= query string.
 *
 * page.tsx is a client component so it cannot export metadata, so this layout
 * carries the noindex tag. Keeping it out of the index with metadata rather
 * than a robots.txt Disallow is deliberate: a Disallow hides the tag from
 * crawlers and produced a Search Console "Blocked by robots.txt" report.
 */
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function MarketplaceSuccessLayout({ children }: { children: React.ReactNode }) {
  return children;
}
