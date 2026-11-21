import { Platform } from 'react-native';
import Purchases, {
  LOG_LEVEL,
  PURCHASES_ERROR_CODE,
  isPurchasesError,
  type CustomerInfo,
  type PurchasesOffering,
  type PurchasesPackage,
} from 'react-native-purchases';

/**
 * RevenueCat is the source of truth for whether a store purchase exists; the
 * webhook is what turns that purchase into `isPro` on the account the export
 * API reads. Nothing here grants access on its own.
 *
 * The SDK identifies the buyer by their Supabase user id (see `_layout.tsx`),
 * because that is the id the export API links onto the account row. The same row
 * is what a website subscription is written to, so one subscription covers both
 * and cancelling on either platform ends Pro on both.
 */
/** Both entitlements grant Pro; the webhook treats 'agency' as the higher tier. */
const PRO_ENTITLEMENTS = ['pro', 'agency'];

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

const hasProEntitlement = (customerInfo: CustomerInfo) =>
  PRO_ENTITLEMENTS.some(entitlement => Boolean(customerInfo.entitlements.active[entitlement]));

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
export async function checkProStatus(): Promise<boolean> {
  if (!configured) return false;
  try {
    const customerInfo = await Purchases.getCustomerInfo();
    return hasProEntitlement(customerInfo);
  } catch (error) {
    console.warn('RevenueCat: getCustomerInfo failed', error);
    return false;
  }
}

export type ProOffering = {
  offering: PurchasesOffering;
  pkg: PurchasesPackage;
  priceString: string;
  periodLabel: string;
};

/** ISO-8601 period ("P1M", "P1Y") to something a shopper reads. */
function periodLabel(period: string | null): string {
  if (!period) return '';
  if (period.includes('Y')) return '/ year';
  if (period.includes('W')) return '/ week';
  if (period.includes('D')) return '/ day';
  if (period.includes('M')) return '/ month';
  return '';
}

/** The package to sell: the offering's monthly plan, else annual, else first. */
export async function getProOffering(): Promise<ProOffering | null> {
  if (!configured) return null;
  try {
    const offerings = await Purchases.getOfferings();
    const offering = offerings.current;
    if (!offering) return null;
    const pkg = offering.monthly ?? offering.annual ?? offering.availablePackages[0];
    if (!pkg) return null;
    return {
      offering,
      pkg,
      priceString: pkg.product.priceString,
      periodLabel: periodLabel(pkg.product.subscriptionPeriod),
    };
  } catch (error) {
    console.warn('RevenueCat: getOfferings failed', error);
    return null;
  }
}

export type PurchaseOutcome =
  | { status: 'purchased' }
  | { status: 'cancelled' }
  | { status: 'pending' }
  | { status: 'failed'; message: string };

/**
 * Buy the plan. "pending" means the store accepted the order but has not
 * settled it (e.g. cash payment on Google Play), so Pro is not granted yet.
 */
export async function purchasePro(pkg: PurchasesPackage): Promise<PurchaseOutcome> {
  if (!configured) {
    return { status: 'failed', message: 'Subscriptions are not available in this build.' };
  }

  try {
    const { customerInfo } = await Purchases.purchasePackage(pkg);
    return hasProEntitlement(customerInfo) ? { status: 'purchased' } : { status: 'pending' };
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
export async function restorePro(): Promise<PurchaseOutcome> {
  if (!configured) {
    return { status: 'failed', message: 'Subscriptions are not available in this build.' };
  }
  try {
    const customerInfo = await Purchases.restorePurchases();
    return hasProEntitlement(customerInfo)
      ? { status: 'purchased' }
      : { status: 'failed', message: 'No active subscription was found for your store account.' };
  } catch (error) {
    if (isPurchasesError(error)) return { status: 'failed', message: error.message };
    return {
      status: 'failed',
      message: error instanceof Error ? error.message : 'Restore failed.',
    };
  }
}
