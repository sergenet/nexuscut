import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { UUID_RE, hashIdentifier } from '@/lib/exportIdentity';
import { decideGrant, decideRevoke, type EntitlementState } from '@/lib/proEntitlement';

/**
 * RevenueCat webhook: the only thing that turns a store purchase into Pro.
 *
 * RevenueCat identifies the buyer with an `app_user_id`. The app sets that to the
 * customer's Supabase user id (see `lib/revenuecat.ts`), and the export API links
 * the same id onto the account row, so `User.supabaseUserId` is the join.
 *
 * Purchases made before accounts existed carried the install UUID instead; those
 * still resolve through `sha256(app_user_id) = clerkId`.
 *
 * Web (Stripe) and the store sell the same plan against the same account, so
 * every change goes through decideGrant/decideRevoke: the channel that granted
 * access most recently owns it, an out-of-order renewal cannot rewind an expiry,
 * and one channel's refund never cancels a plan the other channel is charging
 * for. Because both channels write this one row, cancelling on either platform
 * ends Pro on the other.
 *
 * Configure in RevenueCat: Project settings -> Integrations -> Webhooks.
 *   URL:    https://nexuscut.io/api/revenuecat/webhook
 *   Header: Authorization: Bearer $REVENUECAT_WEBHOOK_TOKEN
 */

const CHANNEL = 'revenuecat' as const;

type RevenueCatEvent = {
  id?: string;
  type?: string;
  app_user_id?: string;
  original_app_user_id?: string;
  transferred_from?: string[] | null;
  transferred_to?: string[] | null;
  entitlement_ids?: string[] | null;
  product_id?: string | null;
  environment?: string | null;
  expiration_at_ms?: number | null;
  store?: string | null;
};

type Tier = 'creator' | 'pro' | 'agency';

type EntitlementRow = { id: string; billingSource: string | null; proExpiresAt: Date | null };

const ENTITLEMENT_FIELDS = { id: true, billingSource: true, proExpiresAt: true } as const;

/** Events that should leave the account with paid access. */
const GRANT_EVENTS = new Set([
  'INITIAL_PURCHASE',
  'RENEWAL',
  'UNCANCELLATION',
  'PRODUCT_CHANGE',
  'NON_RENEWING_PURCHASE',
  'SUBSCRIPTION_EXTENDED',
]);

/**
 * Events that should remove paid access.
 *
 * CANCELLATION is deliberately absent: cancelling turns off auto-renew while
 * access continues until the paid period ends, and RevenueCat sends EXPIRATION
 * at that point. Revoking on CANCELLATION would cut off paid time the customer
 * already paid for.
 */
const REVOKE_EVENTS = new Set(['EXPIRATION', 'REFUND', 'SUBSCRIPTION_PAUSED']);

const PAID_ENTITLEMENTS = ['creator', 'pro', 'agency'] as const;

/**
 * Which website plan a store event grants.
 *
 * RevenueCat entitlements carry the tier directly. Older products created
 * before Creator/Agency existed sent only the product id, so fall back to it
 * and treat anything unrecognised as Pro, the original store plan.
 */
function tierFromEvent(event: RevenueCatEvent): Tier {
  const entitlements = event.entitlement_ids ?? [];
  if (entitlements.includes('agency')) return 'agency';
  if (entitlements.includes('pro')) return 'pro';
  if (entitlements.includes('creator')) return 'creator';

  const productId = (event.product_id ?? '').toLowerCase();
  if (productId.includes('agency')) return 'agency';
  if (productId.includes('creator')) return 'creator';
  return 'pro';
}

function hasEntitlement(event: RevenueCatEvent): boolean {
  const entitlements = event.entitlement_ids ?? [];
  if (PAID_ENTITLEMENTS.some(tier => entitlements.includes(tier))) return true;

  // Product-based fallback for purchases whose entitlement ids are omitted.
  const productId = (event.product_id ?? '').toLowerCase();
  return productId.includes('.creator.') || productId.includes('.pro.') || productId.includes('.agency.');
}

function expiresAtFromEvent(event: RevenueCatEvent): Date | null {
  return typeof event.expiration_at_ms === 'number' ? new Date(event.expiration_at_ms) : null;
}

function stateOf(row: EntitlementRow): EntitlementState {
  return { billingSource: row.billingSource, proExpiresAt: row.proExpiresAt };
}

/**
 * The account a purchase belongs to: the Supabase identity first, then the
 * install identity used before the app required sign-in.
 *
 * No row means the purchase arrived before the app had linked the account. The
 * row is never created here, because a store id alone carries no email — that
 * would strand Pro on an account the customer can never sign in to.
 */
async function findEntitlementUser(appUserId: string | undefined): Promise<EntitlementRow | null> {
  if (!appUserId || !UUID_RE.test(appUserId)) return null;

  const account = await prisma.user.findUnique({
    where: { supabaseUserId: appUserId },
    select: ENTITLEMENT_FIELDS,
  });
  if (account) return account;

  return prisma.user.findUnique({
    where: { clerkId: hashIdentifier(appUserId) },
    select: ENTITLEMENT_FIELDS,
  });
}

async function grant(user: EntitlementRow, tier: Tier, expiresAt: Date | null): Promise<string> {
  const decision = decideGrant(stateOf(user), CHANNEL, expiresAt);
  if (!decision.apply) return decision.reason;

  // An event with no period end (a non-renewing purchase) must not erase an
  // expiry this same channel already reported; on a channel takeover it should
  // clear the old channel's expiry, because this grant has no end date.
  const writeExpiry = expiresAt !== null || user.billingSource !== CHANNEL;

  await prisma.user.update({
    where: { id: user.id },
    data: {
      isPro: true,
      planTier: tier,
      billingSource: CHANNEL,
      ...(writeExpiry ? { proExpiresAt: expiresAt } : {}),
    },
  });
  return decision.reason;
}

async function revoke(user: EntitlementRow, expiresAt: Date | null): Promise<string> {
  const decision = decideRevoke(stateOf(user), CHANNEL, expiresAt);
  if (!decision.apply) return decision.reason;

  await prisma.user.update({
    where: { id: user.id },
    data: { isPro: false, planTier: 'free', billingSource: null, proExpiresAt: null },
  });
  return decision.reason;
}

export async function POST(req: Request) {
  const token = process.env.REVENUECAT_WEBHOOK_TOKEN;

  if (!token) {
    // Refuse rather than accept unauthenticated grants: anyone could mint Pro.
    console.error('RevenueCat webhook rejected: REVENUECAT_WEBHOOK_TOKEN is not configured.');
    return NextResponse.json({ error: 'Webhook verification is not configured' }, { status: 503 });
  }

  const authorization = req.headers.get('authorization') ?? '';
  if (authorization !== `Bearer ${token}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let payload: { event?: RevenueCatEvent };
  try {
    payload = (await req.json()) as { event?: RevenueCatEvent };
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const event = payload.event;
  if (!event?.type) {
    return NextResponse.json({ error: 'Missing event type' }, { status: 400 });
  }

  // Store test purchases must never unlock production Pro.
  if (event.environment === 'SANDBOX' && process.env.REVENUECAT_ALLOW_SANDBOX !== 'true') {
    console.log(`RevenueCat sandbox event ignored: ${event.type}`);
    return NextResponse.json({ received: true, ignored: 'sandbox' });
  }

  try {
    if (event.type === 'TRANSFER') {
      // Restore Purchases moves the entitlement between two identities.
      const outcomes: string[] = [];
      for (const from of event.transferred_from ?? []) {
        const user = await findEntitlementUser(from);
        if (user) outcomes.push(`revoked:${await revoke(user, null)}`);
      }
      for (const to of event.transferred_to ?? []) {
        const user = await findEntitlementUser(to);
        if (user) {
          outcomes.push(`granted:${await grant(user, tierFromEvent(event), expiresAtFromEvent(event))}`);
        }
      }
      return NextResponse.json({ received: true, outcomes });
    }

    const appUserId = event.app_user_id ?? event.original_app_user_id;
    const user = await findEntitlementUser(appUserId);

    if (!user) {
      // Surface it instead of guessing: granting here would create a paid
      // account nobody can sign in to. The paywall links the account before it
      // sells, so this means the purchase predates that link or came from an
      // anonymous store id.
      console.error(
        `RevenueCat event ${event.type} has an unmapped app_user_id (${String(appUserId)}). ` +
          'Purchases must be made while signed in so the account can be resolved.'
      );
      return NextResponse.json({ received: true, ignored: 'unmapped-app-user-id' });
    }

    if (GRANT_EVENTS.has(event.type)) {
      if (!hasEntitlement(event)) {
        return NextResponse.json({ received: true, ignored: 'no-entitlement' });
      }
      const outcome = await grant(user, tierFromEvent(event), expiresAtFromEvent(event));
      console.log(`RevenueCat ${event.type} for ${user.id}: ${outcome}`);
      return NextResponse.json({ received: true, outcome });
    }

    if (REVOKE_EVENTS.has(event.type)) {
      // A refund returns money, so it is not subject to expiry ordering — but it
      // still only speaks for this channel.
      const expiresAt = event.type === 'EXPIRATION' ? expiresAtFromEvent(event) : null;
      const outcome = await revoke(user, expiresAt);
      console.log(`RevenueCat ${event.type} for ${user.id}: ${outcome}`);
      return NextResponse.json({ received: true, outcome });
    }

    // Events we do not act on (e.g. CANCELLATION, BILLING_ISSUE): acknowledge so
    // RevenueCat stops retrying, but change nothing.
    return NextResponse.json({ received: true, ignored: event.type });
  } catch (error) {
    console.error('RevenueCat webhook failed:', error);
    // Non-2xx makes RevenueCat retry, which is what we want on a transient DB error.
    return NextResponse.json({ error: 'Webhook processing failed' }, { status: 500 });
  }
}
