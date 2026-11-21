import type Stripe from 'stripe';

/** Who grants paid access for an account. */
export type BillingChannel = 'stripe' | 'revenuecat';

export type EntitlementState = {
  billingSource: string | null;
  proExpiresAt: Date | null;
};

export type Decision = { apply: boolean; reason: string };

/**
 * Whether an incoming grant should overwrite the stored entitlement.
 *
 * Web and mobile sell the same Pro plan against one account, and each channel
 * reports its own lifecycle. The channel that most recently granted access owns
 * it, so a purchase on one channel is never undone by the other channel's stale
 * view. Within one channel, an older period end loses to a newer one — that is
 * what stops a retried, out-of-order renewal from rewinding an expiry.
 */
export function decideGrant(
  state: EntitlementState,
  channel: BillingChannel,
  expiresAt: Date | null
): Decision {
  const sameChannel = state.billingSource === channel;

  if (sameChannel && state.proExpiresAt && expiresAt && expiresAt < state.proExpiresAt) {
    return { apply: false, reason: 'stale-grant' };
  }

  return {
    apply: true,
    reason: sameChannel ? 'renewal' : 'channel-takeover',
  };
}

/**
 * Whether an incoming revoke should remove paid access.
 *
 * A revoke only speaks for the channel that owns the entitlement: a mobile
 * refund must not cancel a subscription the customer is paying for on the web.
 * A stored expiry newer than the event's means the event is a late delivery of
 * a lapsed period, so it is ignored.
 */
export function decideRevoke(
  state: EntitlementState,
  channel: BillingChannel,
  expiresAt: Date | null = null
): Decision {
  // A null source means the row predates channel tracking. Treat it as fair
  // game so a real refund is never ignored, which would leave access open.
  if (state.billingSource !== null && state.billingSource !== channel) {
    return { apply: false, reason: 'owned-by-other-channel' };
  }

  if (expiresAt && state.proExpiresAt && expiresAt < state.proExpiresAt) {
    return { apply: false, reason: 'stale-revoke' };
  }

  return { apply: true, reason: 'revoke' };
}

/**
 * Period end of a Stripe subscription.
 *
 * Recent API versions moved `current_period_end` from the subscription onto its
 * items, so read both rather than depending on one shape.
 */
export function subscriptionPeriodEnd(subscription: Stripe.Subscription): Date | null {
  const legacy = subscription as Stripe.Subscription & { current_period_end?: number };
  const firstItem = subscription.items?.data?.[0] as { current_period_end?: number } | undefined;
  const seconds = legacy.current_period_end ?? firstItem?.current_period_end;
  return typeof seconds === 'number' ? new Date(seconds * 1000) : null;
}
