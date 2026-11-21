import { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Platform,
  ActivityIndicator,
  Linking,
} from 'react-native';
import { useRouter } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import type { ComponentProps } from 'react';
import {
  getProOffering,
  purchasePro,
  restorePro,
  manageStoreSubscription,
  type ProOffering,
} from '../lib/revenuecat';
import { getAccount } from '../lib/account';
import { fetchExportAllowance, apiBase, type ExportAllowance } from '../lib/export-allowance';
import EmailSignIn from '../components/EmailSignIn';

/**
 * Sells the real plan against the customer's account.
 *
 * Access is granted by the webhook, not by this screen: after a purchase the
 * screen asks the server until it reports Pro, so the cap shown in the editor and
 * the entitlement can never disagree. Signing in is required before buying,
 * because a purchase with no account could not be granted to anyone and would
 * not follow the customer to the website.
 */
export default function Paywall() {
  const router = useRouter();

  const [signedIn, setSignedIn] = useState(false);
  const [accountEmail, setAccountEmail] = useState('');

  const [allowance, setAllowance] = useState<ExportAllowance | null>(null);
  const [checking, setChecking] = useState(true);

  const [offering, setOffering] = useState<ProOffering | null>(null);
  const [loadingOffering, setLoadingOffering] = useState(true);

  const [busy, setBusy] = useState<'purchase' | 'restore' | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const isActive = allowance?.isPro === true;
  // The server answers from the account only when it could verify the token.
  // Without that, a purchase could not be matched to the account, so it is not
  // offered at all rather than taking money for an entitlement we cannot grant.
  const linked = allowance?.account === true;

  const loadAccountState = useCallback(async () => {
    const me = await getAccount();
    setSignedIn(Boolean(me));
    setAccountEmail(me?.email ?? '');
    const next = await fetchExportAllowance();
    setAllowance(next);
    setChecking(false);
  }, []);

  useEffect(() => {
    // Deferred so the first paint is not blocked reading the account.
    void Promise.resolve().then(loadAccountState);
    let active = true;
    getProOffering().then(result => {
      if (!active) return;
      setOffering(result);
      setLoadingOffering(false);
    });
    return () => {
      active = false;
    };
  }, [loadAccountState]);

  /** Ask the server until the webhook has applied the purchase, or give up. */
  const waitForServerEntitlement = async () => {
    setConfirming(true);
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const next = await fetchExportAllowance();
      if (next?.isPro) {
        setAllowance(next);
        setConfirming(false);
        return true;
      }
      await new Promise(resolve => setTimeout(resolve, 2000));
    }
    setConfirming(false);
    return false;
  };

  const handlePurchase = async () => {
    if (!offering) {
      setMessage('Subscriptions are not available in this build. Please try again later.');
      return;
    }

    setBusy('purchase');
    setMessage(null);
    const outcome = await purchasePro(offering.pkg);
    setBusy(null);

    if (outcome.status === 'purchased') {
      const applied = await waitForServerEntitlement();
      if (!applied) {
        setMessage(
          'Payment received. Pro can take a minute to reach your account — it will apply to exports automatically.'
        );
      }
    } else if (outcome.status === 'pending') {
      setMessage('Payment is pending with the store. Pro unlocks as soon as it settles.');
    } else if (outcome.status === 'failed') {
      setMessage(outcome.message);
    }
  };

  const handleRestore = async () => {
    setBusy('restore');
    setMessage(null);
    const outcome = await restorePro();
    setBusy(null);

    if (outcome.status === 'purchased') {
      const applied = await waitForServerEntitlement();
      if (!applied) setMessage('Restored. Pro will appear on your account shortly.');
    } else if (outcome.status === 'failed') {
      setMessage(outcome.message);
    }
  };

  /**
   * Cancelling where the plan was bought: the website's billing portal for a web
   * subscription, the store's own screen for a purchase made here.
   */
  const handleManage = async () => {
    if (allowance?.billingSource === 'revenuecat') {
      const opened = await manageStoreSubscription();
      if (opened) return;
    }
    await Linking.openURL(`${apiBase() || 'https://nexuscut.io'}/account`);
  };

  const features: Array<{ title: string; desc: string; icon: ComponentProps<typeof Ionicons>['name'] }> = [
    { title: 'Unlimited exports', desc: 'Free accounts render 10 exports a month.', icon: 'infinite-outline' },
    { title: '1080p instead of 720p', desc: 'Free renders are capped at 720p by the renderer.', icon: 'videocam-outline' },
    { title: 'Priority rendering', desc: 'Pro jobs are queued ahead of standard ones.', icon: 'flash-outline' },
    { title: 'Brand Kit', desc: 'Your logo and fonts applied to every export.', icon: 'color-palette-outline' },
  ];

  const priceLabel = offering
    ? `Unlock Pro · ${offering.priceString} ${offering.periodLabel}`.trim()
    : Platform.OS === 'web'
      ? 'Subscribe on nexuscut.io'
      : 'Subscriptions unavailable';

  let actionLabel = priceLabel;
  if (isActive) actionLabel = 'Manage subscription';
  else if (confirming) actionLabel = 'Activating…';
  else if (busy === 'purchase') actionLabel = 'Processing…';
  else if (loadingOffering) actionLabel = 'Loading price…';

  // Signed out, the sign-in card is the only action; the purchase button only
  // appears once an account exists to attach the subscription to.
  const showPrimary = isActive || signedIn;
  const actionDisabled = isActive
    ? false
    : confirming || busy !== null || loadingOffering || !offering;

  const handleAction = () => {
    if (isActive) return void handleManage();
    if (!linked) {
      setMessage('Your account could not be reached yet. Check your connection and try again.');
      return;
    }
    return void handlePurchase();
  };

  return (
    <View style={styles.container}>
      <LinearGradient colors={['#064e3b', '#022c22', '#000000']} style={StyleSheet.absoluteFill} />

      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.header}>
          <Text style={styles.badge}>PRO</Text>
          <Text style={styles.title}>{isActive ? 'Pro is active' : 'Unlock NexusCut Pro'}</Text>
          <Text style={styles.subtitle}>
            {isActive
              ? `Your subscription is on ${accountEmail || 'this account'}. It works here and on nexuscut.io, and you only pay once.`
              : 'Everything the free plan leaves out, in one subscription. One account covers the app and the website.'}
          </Text>
        </View>

        {isActive ? (
          <View style={styles.successCard}>
            <Ionicons name="checkmark-circle" size={40} color="#10b981" />
            <Text style={styles.successText}>
              Unlimited exports at up to 1080p, with priority rendering and your Brand Kit.
            </Text>
            <Text style={styles.successMeta}>
              {allowance?.billingSource === 'stripe'
                ? 'Billed on nexuscut.io'
                : allowance?.billingSource === 'revenuecat'
                  ? 'Billed through your app store'
                  : 'Billed through NexusCut'}
            </Text>
          </View>
        ) : (
          <View style={styles.featuresContainer}>
            {features.map((item, index) => (
              <View key={index} style={styles.featureItem}>
                <View style={styles.iconContainer}>
                  <Ionicons name={item.icon} size={24} color="#10b981" />
                </View>
                <View style={styles.featureTextContainer}>
                  <Text style={styles.featureTitle}>{item.title}</Text>
                  <Text style={styles.featureDesc}>{item.desc}</Text>
                </View>
              </View>
            ))}

            {!signedIn && <EmailSignIn onSignedIn={loadAccountState} />}

            {signedIn && !checking && !linked && (
              <Text style={styles.unavailable}>
                Your account could not be reached. Check your connection; subscriptions are hidden until it
                can be, so you are never charged for a plan we cannot apply.
              </Text>
            )}

            {!loadingOffering && !offering && (
              <Text style={styles.unavailable}>
                {Platform.OS === 'web'
                  ? 'Subscribe on nexuscut.io — purchases cannot be completed in the browser here.'
                  : 'No subscription is configured for this store build yet.'}
              </Text>
            )}
          </View>
        )}
      </ScrollView>

      {Platform.OS === 'ios' ? (
        <BlurView intensity={80} tint="dark" style={styles.bottomBar}>
          <ActionButtons
            actionLabel={actionLabel}
            actionDisabled={actionDisabled}
            busy={busy}
            showPrimary={showPrimary}
            message={message}
            isActive={isActive}
            showRestore={!isActive && signedIn}
            onAction={handleAction}
            onRestore={handleRestore}
            onClose={() => router.back()}
            onManage={handleManage}
          />
        </BlurView>
      ) : (
        <View style={[styles.bottomBar, styles.bottomBarAndroid]}>
          <ActionButtons
            actionLabel={actionLabel}
            actionDisabled={actionDisabled}
            busy={busy}
            showPrimary={showPrimary}
            message={message}
            isActive={isActive}
            showRestore={!isActive && signedIn}
            onAction={handleAction}
            onRestore={handleRestore}
            onClose={() => router.back()}
            onManage={handleManage}
          />
        </View>
      )}
    </View>
  );
}

const ActionButtons = ({
  actionLabel,
  actionDisabled,
  busy,
  showPrimary,
  message,
  isActive,
  showRestore,
  onAction,
  onRestore,
  onClose,
  onManage,
}: {
  actionLabel: string;
  actionDisabled: boolean;
  busy: 'purchase' | 'restore' | null;
  showPrimary: boolean;
  message: string | null;
  isActive: boolean;
  showRestore: boolean;
  onAction: () => void;
  onRestore: () => void;
  onClose: () => void;
  onManage: () => void;
}) => (
  <>
    {message && <Text style={styles.message}>{message}</Text>}

    {showPrimary && (
      <TouchableOpacity
        style={[styles.subscribeBtn, actionDisabled && styles.subscribeBtnDisabled]}
        activeOpacity={0.8}
        disabled={actionDisabled}
        onPress={onAction}
      >
        <LinearGradient
          colors={actionDisabled ? ['#3f3f46', '#27272a'] : ['#10b981', '#059669']}
          style={styles.subscribeGradient}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
        >
          {busy === 'purchase' ? (
            <ActivityIndicator color="#022c22" />
          ) : (
            <Text style={styles.subscribeText}>{actionLabel}</Text>
          )}
        </LinearGradient>
      </TouchableOpacity>
    )}

    {showRestore && (
      <TouchableOpacity style={styles.restoreBtn} onPress={onRestore} disabled={busy !== null}>
        {busy === 'restore' ? (
          <ActivityIndicator color="#a1a1aa" size="small" />
        ) : (
          <Text style={styles.restoreText}>Restore purchases</Text>
        )}
      </TouchableOpacity>
    )}

    {isActive && (
      <TouchableOpacity style={styles.restoreBtn} onPress={onManage} disabled={busy !== null}>
        <Text style={styles.restoreText}>Cancel or change plan</Text>
      </TouchableOpacity>
    )}

    <TouchableOpacity style={styles.cancelBtn} onPress={onClose}>
      <Text style={styles.cancelText}>{isActive ? 'Done' : 'Maybe Later'}</Text>
    </TouchableOpacity>
  </>
);

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000',
  },
  scrollContent: {
    padding: 24,
    paddingTop: 60,
    paddingBottom: 240,
  },
  header: {
    alignItems: 'center',
    marginBottom: 40,
  },
  badge: {
    backgroundColor: '#059669',
    color: '#fff',
    fontWeight: '900',
    fontSize: 12,
    letterSpacing: 2,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 8,
    overflow: 'hidden',
    marginBottom: 16,
  },
  title: {
    fontSize: 32,
    fontWeight: '900',
    color: '#fff',
    textAlign: 'center',
    marginBottom: 12,
    letterSpacing: -1,
  },
  subtitle: {
    fontSize: 16,
    color: '#a1a1aa',
    textAlign: 'center',
    lineHeight: 24,
  },
  featuresContainer: {
    gap: 24,
  },
  featureItem: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.03)',
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.05)',
  },
  iconContainer: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: 'rgba(16, 185, 129, 0.1)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 16,
  },
  featureTextContainer: {
    flex: 1,
  },
  featureTitle: {
    color: '#fff',
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 4,
  },
  featureDesc: {
    color: '#a1a1aa',
    fontSize: 14,
    lineHeight: 20,
  },
  unavailable: {
    color: '#a1a1aa',
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 20,
  },
  successCard: {
    alignItems: 'center',
    gap: 16,
    backgroundColor: 'rgba(16, 185, 129, 0.08)',
    borderColor: 'rgba(16, 185, 129, 0.3)',
    borderWidth: 1,
    borderRadius: 16,
    padding: 24,
  },
  successText: {
    color: '#e4e4e7',
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
  },
  successMeta: {
    color: '#10b981',
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
  },
  bottomBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    padding: 24,
    paddingBottom: 40,
  },
  bottomBarAndroid: {
    backgroundColor: 'rgba(0,0,0,0.9)',
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.1)',
  },
  message: {
    color: '#fbbf24',
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
    marginBottom: 12,
  },
  subscribeBtn: {
    shadowColor: '#10b981',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.4,
    shadowRadius: 12,
    elevation: 8,
    marginBottom: 8,
  },
  subscribeBtnDisabled: {
    shadowOpacity: 0,
    elevation: 0,
  },
  subscribeGradient: {
    paddingVertical: 16,
    borderRadius: 100,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 56,
  },
  subscribeText: {
    color: '#022c22',
    fontWeight: '900',
    fontSize: 17,
  },
  restoreBtn: {
    paddingVertical: 10,
    alignItems: 'center',
  },
  restoreText: {
    color: '#a1a1aa',
    fontWeight: '600',
    fontSize: 14,
  },
  cancelBtn: {
    paddingVertical: 8,
    alignItems: 'center',
  },
  cancelText: {
    color: '#a1a1aa',
    fontWeight: '600',
    fontSize: 15,
  },
});
