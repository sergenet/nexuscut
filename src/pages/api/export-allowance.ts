import type { NextApiRequest, NextApiResponse } from 'next';
import prisma from '@/lib/prisma';
import { hashIdentifier, resolveExportIdentity } from '@/lib/exportIdentity';
import { resolveAccountUser } from '@/lib/accountAuth';

/** Mirrors the cap enforced in /api/export so the two can never disagree silently. */
const FREE_EXPORT_LIMIT = 10;
const FREE_MAX_HEIGHT = 720;
const PAID_MAX_HEIGHT = 1080;

const currentPeriodStart = () => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
};

const nextPeriodStart = () => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
};

/**
 * Reports what the caller may export before they start, so the limit is visible
 * up front instead of surfacing as a failure after a render.
 */
function respond(
  res: NextApiResponse,
  user: { planTier: string; isPro: boolean; exportCount: number; exportPeriodStart: Date | null; billingSource?: string | null },
  account = false
) {
  const periodStart = currentPeriodStart();
  const resetAt = nextPeriodStart();

  // A stale counter belongs to last month; report it as zero rather than
  // writing on a read, so a failed export never resets an allowance.
  const used = user.exportPeriodStart && user.exportPeriodStart >= periodStart ? user.exportCount : 0;
  // Same rule the export API uses, so the number shown is the number enforced.
  const isPro = !(user.planTier === 'free' && !user.isPro);
  const remaining = isPro ? null : Math.max(0, FREE_EXPORT_LIMIT - used);

  res.setHeader('Cache-Control', 'private, no-store');
  return res.status(200).json({
    authenticated: true,
    account,
    planTier: user.planTier,
    isPro,
    used,
    limit: isPro ? null : FREE_EXPORT_LIMIT,
    remaining,
    canExport: isPro || (remaining ?? 0) > 0,
    maxHeight: isPro ? PAID_MAX_HEIGHT : FREE_MAX_HEIGHT,
    // Where the plan was bought, so the app can send "manage" to the store or
    // to the website's billing portal.
    billingSource: user.billingSource ?? null,
    resetAt: resetAt.toISOString(),
  });
}
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    // A signed-in app user is answered from their account, so the plan they
    // bought on the website shows up here and a purchase made in the app shows
    // up on the website.
    const account = await resolveAccountUser(req.headers.authorization);
    if (account) return respond(res, account, true);

    const { identity, isAnonymous } = resolveExportIdentity(req);

    if (isAnonymous) {
      // No usable identity: a fresh guest record would tell an untracked caller
      // it has a full allowance, and writing one per scan is pure table growth.
      // The export API mints its own guest at render time anyway.
      return res.status(200).json({
        authenticated: false,
        account: false,
        planTier: 'free',
        isPro: false,
        used: 0,
        limit: FREE_EXPORT_LIMIT,
        remaining: FREE_EXPORT_LIMIT,
        canExport: true,
        maxHeight: FREE_MAX_HEIGHT,
        billingSource: null,
        resetAt: nextPeriodStart().toISOString(),
      });
    }

    const clerkId = hashIdentifier(identity);
    const user = await prisma.user.upsert({
      where: { clerkId },
      update: {},
      create: { clerkId },
    });

    return respond(res, user);
  } catch (error) {
    console.error('Export allowance lookup failed:', error);
    return res.status(500).json({ error: 'Could not read export allowance' });
  }
}
