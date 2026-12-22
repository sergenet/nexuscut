import { Platform } from 'react-native';
import Purchases, {
  LOG_LEVEL,
  PURCHASES_ERROR_CODE,
  isPurchasesError,
  type CustomerInfo,
  type PurchasesOffering,
  type PurchasesPackage,
} from 'react-native-purchases';
import { PAID_PLANS, PAID_TIERS, type PaidTier } from './plans';

/**
 * RevenueCat is the source of truth for whether a store purchase exists; the
 * webhook is what turns that purchase into `isPro` / `planTier` on the account
 * the export API reads. Nothing here grants access on its own.
 *
 * The SDK identifies the buyer by their Supabase user id (see `_layout.tsx`),
 * because that is the id the export API links onto the account row. The same row
 * is what a website subscription is written to, so one subscription covers both
 * and cancelling on either platform ends paid access on both.
 *
 * The app sells the same Creator, Pro, and Agency plans as nexuscut.io. Each
 * plan is a separate store product; RevenueCat maps it to an entitlement named
 * after the tier (`creator`, `pro`, `agency`).
 */
const PAID_ENTITLEMENTS: PaidTier[] = PAID_TIERS;

let configured = false;

/** Public SDK keys, per platform. A store key is not a secret, but it is still
 *  configuration, so billing stays off rather than crashing when it is absent. */
function platformApiKey(): string | null {
  if (Platform.OS === 'android') return process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY || null;
  if (Platform.OS === 'ios') return process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY || null;
  return null;
}

/** Safe to call on every launch. Returns false when this build cannot sell. */
export function initializeRevenueCat(): boolean {
  if (configured) return true;

  const apiKey = platformApiKey();
  if (!apiKey) {
    console.warn(
      'RevenueCat: no public SDK key for this platform, so subscriptions are unavailable in this build.'
    );
    return false;
  }

  try {
    Purchases.configure({ apiKey });
    if (process.env.NODE_ENV !== 'production') {
      void Purchases.setLogLevel(LOG_LEVEL.DEBUG);
    }
    configured = true;
    return true;
  } catch (error) {
    console.warn('RevenueCat: configure failed', error);
    return false;
  }
}

export const isBillingConfigured = () => configured;

const activeEntitlements = (customerInfo: CustomerInfo) =>
  PAID_ENTITLEMENTS.filter(tier => Boolean(customerInfo.entitlements.active[tier]));

const hasPaidEntitlement = (customerInfo: CustomerInfo) =>
  activeEntitlements(customerInfo).length > 0;

/** The highest active store tier: agency > pro > creator. */
export function activeTierFromCustomerInfo(customerInfo: CustomerInfo): PaidTier | null {
  const active = activeEntitlements(customerInfo);
  if (active.length === 0) return null;
  if (active.includes('agency')) return 'agency';
  if (active.includes('pro')) return 'pro';
  return 'creator';
}

/**
 * Ties the purchase to the signed-in account. Called on launch and on every
 * auth change; signing out returns the SDK to an anonymous id, because a
 * purchase with no account cannot be granted to anyone.
 */
export async function identifyBillingUser(appUserId: string | null): Promise<boolean> {
  if (!configured) return false;
  try {
    if (appUserId) await Purchases.logIn(appUserId);
    else await Purchases.logOut();
    return true;
  } catch (error) {
    console.warn('RevenueCat: identity sync failed', error);
    return false;
  }
}

/**
 * The store's own subscription screen, where the customer can change or cancel.
 * Returns false when billing is not configured in this build.
 */
export async function manageStoreSubscription(): Promise<boolean> {
  if (!configured) return false;
  try {
    await Purchases.showManageSubscriptions();
    return true;
  } catch (error) {
    console.warn('RevenueCat: showManageSubscriptions failed', error);
    return false;
  }
}

/** Purchases made on this device, straight from the store. */
export async function checkPaidStatus(): Promise<PaidTier | null> {
  if (!configured) return null;
  try {
    const customerInfo = await Purchases.getCustomerInfo();
    return activeTierFromCustomerInfo(customerInfo);
  } catch (error) {
    console.warn('RevenueCat: getCustomerInfo failed', error);
    return null;
  }
}

export type PlanOffering = {
  tier: PaidTier;
  offering: PurchasesOffering;
  pkg: PurchasesPackage;
  priceString: string;
  periodLabel: string;
  productId: string;
};

export type PlanOfferings = Partial<Record<PaidTier, PlanOffering>>;

/** ISO-8601 period ("P1M", "P1Y") to something a shopper reads. */
function periodLabel(period: string | null): string {
  if (!period) return '';
  if (period.includes('Y')) return '/ year';
  if (period.includes('W')) return '/ week';
  if (period.includes('D')) return '/ day';
  if (period.includes('M')) return '/ month';
  return '';
}

const tierForPackage = (pkg: PurchasesPackage, offering: PurchasesOffering): PaidTier | null => {
  const productId = pkg.product.identifier.toLowerCase();
  const packageId = pkg.identifier.toLowerCase();
  const offeringId = offering.identifier.toLowerCase();

  for (const plan of PAID_PLANS) {
    if (productId === plan.storeProductId.toLowerCase()) return plan.id;
  }
  for (const tier of PAID_TIERS) {
    if (offeringId === tier || productId.includes(`.${tier}.`) || packageId.includes(tier)) {
      return tier;
    }
  }
  return null;
};

const preferredPackage = (offering: PurchasesOffering): PurchasesPackage | null =>
  offering.monthly ?? offering.annual ?? offering.availablePackages[0] ?? null;

/**
 * The offering for each website plan, from whatever the RevenueCat dashboard
 * configures:
 *
 *  - a separate offering per tier (identifier `creator`, `pro`, `agency`), or
 *  - packages in one offering whose product id / package id names the tier.
 *
 * The old single-Pro current offering still resolves to Pro. A tier with no
 * configured package is simply left out, so the paywall hides it rather than
 * charging for the wrong plan.
 */
export async function getPlanOfferings(): Promise<PlanOfferings> {
  const result: PlanOfferings = {};
  if (!configured) return result;

  try {
    const offerings = await Purchases.getOfferings();
    const allOfferings = Object.values(offerings.all ?? {}) as PurchasesOffering[];
    if (offerings.current && !allOfferings.some(o => o.identifier === offerings.current?.identifier)) {
      allOfferings.push(offerings.current);
    }

    // 1. A dedicated offering named after the tier.
    for (const tier of PAID_TIERS) {
      const matching = allOfferings.find(offering => offering.identifier.toLowerCase() === tier);
      const pkg = matching ? preferredPackage(matching) : null;
      if (matching && pkg) {
        result[tier] = {
          tier,
          offering: matching,
          pkg,
          priceString: pkg.product.priceString,
          periodLabel: periodLabel(pkg.product.subscriptionPeriod),
          productId: pkg.product.identifier,
        };
      }
    }

    // 2. One offering with three packages, matched by product or package id.
    for (const offering of allOfferings) {
      for (const pkg of offering.availablePackages) {
        const tier = tierForPackage(pkg, offering);
        if (!tier || result[tier]) continue;
        result[tier] = {
          tier,
          offering,
          pkg,
          priceString: pkg.product.priceString,
          periodLabel: periodLabel(pkg.product.subscriptionPeriod),
          productId: pkg.product.identifier,
        };
      }
    }

    // 3. Legacy layout: current monthly package is the original Pro plan.
    if (!result.pro && offerings.current) {
      const pkg = preferredPackage(offerings.current);
      if (pkg) {
        result.pro = {
          tier: 'pro',
          offering: offerings.current,
          pkg,
          priceString: pkg.product.priceString,
          periodLabel: periodLabel(pkg.product.subscriptionPeriod),
          productId: pkg.product.identifier,
        };
      }
    }
  } catch (error) {
    console.warn('RevenueCat: getOfferings failed', error);
  }

  return result;
}

export type PurchaseOutcome =
  | { status: 'purchased'; tier: PaidTier | null }
  | { status: 'cancelled' }
  | { status: 'pending' }
  | { status: 'failed'; message: string };

/**
 * Buy the selected plan. "pending" means the store accepted the order but has
 * not settled it (e.g. cash payment on Google Play), so paid access is not
 * granted yet.
 */
export async function purchasePlan(pkg: PurchasesPackage): Promise<PurchaseOutcome> {
  if (!configured) {
    return { status: 'failed', message: 'Subscriptions are not available in this build.' };
  }

  try {
    const { customerInfo } = await Purchases.purchasePackage(pkg);
    return hasPaidEntitlement(customerInfo)
      ? { status: 'purchased', tier: activeTierFromCustomerInfo(customerInfo) }
      : { status: 'pending' };
  } catch (error) {
    if (isPurchasesError(error)) {
      if (error.code === PURCHASES_ERROR_CODE.PURCHASE_CANCELLED_ERROR) return { status: 'cancelled' };
      if (error.code === PURCHASES_ERROR_CODE.PAYMENT_PENDING_ERROR) return { status: 'pending' };
      return { status: 'failed', message: error.message };
    }
    return {
      status: 'failed',
      message: error instanceof Error ? error.message : 'The purchase could not be completed.',
    };
  }
}

/** Restore Purchases, for a reinstall or a new device with the same store account. */
export async function restorePlan(): Promise<PurchaseOutcome> {
  if (!configured) {
    return { status: 'failed', message: 'Subscriptions are not available in this build.' };
  }
  try {
    const customerInfo = await Purchases.restorePurchases();
    return hasPaidEntitlement(customerInfo)
      ? { status: 'purchased', tier: activeTierFromCustomerInfo(customerInfo) }
      : { status: 'failed', message: 'No active subscription was found for your store account.' };
  } catch (error) {
    if (isPurchasesError(error)) return { status: 'failed', message: error.message };
    return {
      status: 'failed',
      message: error instanceof Error ? error.message : 'Restore failed.',
    };
  }
}
