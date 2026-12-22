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
import { useLocalSearchParams, useRouter } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import {
  getPlanOfferings,
  purchasePlan,
  restorePlan,
  manageStoreSubscription,
  type PlanOffering,
  type PlanOfferings,
} from '../lib/revenuecat';
import { PAID_PLANS, isPaidTier, planForTier, planNameForTier, type PaidTier } from '../lib/plans';
import { getAccount } from '../lib/account';
import { fetchExportAllowance, apiBase, type ExportAllowance } from '../lib/export-allowance';
import EmailSignIn from '../components/EmailSignIn';

/**
 * Sells the same Creator, Pro, and Agency plans as nexuscut.io against the
 * customer's account.
 *
 * Access is granted by the webhook, not by this screen: after a purchase the
 * screen asks the server until it reports paid access, so the cap shown in the
 * editor and the entitlement can never disagree. Signing in is required before
 * buying, because a purchase with no account could not be granted to anyone and
 * would not follow the customer to the website.
 */
export default function Paywall() {
  const router = useRouter();
  const params = useLocalSearchParams<{ tier?: string }>();
  const requestedTier: PaidTier = isPaidTier(params.tier) ? params.tier : 'pro';

  const [signedIn, setSignedIn] = useState(false);
  const [accountEmail, setAccountEmail] = useState('');

  const [allowance, setAllowance] = useState<ExportAllowance | null>(null);
  const [checking, setChecking] = useState(true);

  const [offerings, setOfferings] = useState<PlanOfferings>({});
  const [loadingOfferings, setLoadingOfferings] = useState(true);
  const [selectedTier, setSelectedTier] = useState<PaidTier>(requestedTier);

  const [busy, setBusy] = useState<'purchase' | 'restore' | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const isActive = allowance?.isPro === true;
  const activePlanName = planNameForTier(allowance?.planTier);
  // The server answers from the account only when it could verify the token.
  // Without that, a purchase could not be matched to the account, so it is not
  // offered at all rather than taking money for an entitlement we cannot grant.
  const linked = allowance?.account === true;

  useEffect(() => {
    if (isPaidTier(params.tier)) setSelectedTier(params.tier);
  }, [params.tier]);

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
    getPlanOfferings().then(result => {
      if (!active) return;
      setOfferings(result);
      setLoadingOfferings(false);
      // If the requested plan is not configured in this store build, land on
      // one that can actually be bought.
      if (!result[requestedTier]) {
        const firstAvailable = PAID_PLANS.find(plan => result[plan.id]);
        if (firstAvailable) setSelectedTier(firstAvailable.id);
      }
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadAccountState]);

  const selectedPlan = planForTier(selectedTier);
  const selectedOffering: PlanOffering | undefined = offerings[selectedTier];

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
    if (!selectedOffering) {
      setMessage(`${selectedPlan.name} is not available in this build. Please choose another plan or try again later.`);
      return;
    }

    setBusy('purchase');
    setMessage(null);
    const outcome = await purchasePlan(selectedOffering.pkg);
    setBusy(null);

    if (outcome.status === 'purchased') {
      const applied = await waitForServerEntitlement();
      if (!applied) {
        setMessage(
          `Payment received. ${planNameForTier(outcome.tier ?? selectedTier)} can take a minute to reach your account — it will apply to exports automatically.`
        );
      }
    } else if (outcome.status === 'pending') {
      setMessage('Payment is pending with the store. Your plan unlocks as soon as it settles.');
    } else if (outcome.status === 'failed') {
      setMessage(outcome.message);
    }
  };

  const handleRestore = async () => {
    setBusy('restore');
    setMessage(null);
    const outcome = await restorePlan();
    setBusy(null);

    if (outcome.status === 'purchased') {
      const applied = await waitForServerEntitlement();
      if (!applied) setMessage('Restored. Your plan will appear on your account shortly.');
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

  const priceLabel = selectedOffering
    ? `${selectedOffering.priceString} ${selectedOffering.periodLabel}`.trim()
    : `${selectedPlan.price}${selectedPlan.period}`;

  let actionLabel = `Unlock ${selectedPlan.name} · ${priceLabel}`;
  if (isActive) actionLabel = 'Manage subscription';
  else if (confirming) actionLabel = 'Activating…';
  else if (busy === 'purchase') actionLabel = 'Processing…';
  else if (loadingOfferings) actionLabel = 'Loading price…';
  else if (!selectedOffering) actionLabel = `${selectedPlan.name} unavailable`;

  // Signed out, the sign-in card is the only action; the purchase button only
  // appears once an account exists to attach the subscription to.
  const showPrimary = isActive || signedIn;
  const actionDisabled = isActive
    ? false
    : confirming || busy !== null || loadingOfferings || !selectedOffering;

  const handleAction = () => {
    if (isActive) return void handleManage();
    if (!linked) {
      setMessage('Your account could not be reached yet. Check your connection and try again.');
      return;
    }
    return void handlePurchase();
  };

  const activeSummary =
    allowance?.planTier === 'agency'
      ? 'Everything in Pro plus five switchable client Brand Kits, the agency-priority queue, and commercial client-use rights.'
      : allowance?.planTier === 'pro'
        ? 'Everything in Creator plus Growth Mode, Nexus ScriptCut, priority rendering, and your Brand Kit.'
        : 'Unlimited 1080p exports, all standard editor tools, and the standard export queue.';

  return (
    <View style={styles.container}>
      <LinearGradient colors={['#064e3b', '#022c22', '#000000']} style={StyleSheet.absoluteFill} />

      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.header}>
          <Text style={styles.badge}>{isActive ? activePlanName.toUpperCase() : 'PLANS'}</Text>
          <Text style={styles.title}>
            {isActive ? `${activePlanName} is active` : 'Choose your NexusCut plan'}
          </Text>
          <Text style={styles.subtitle}>
            {isActive
              ? `Your ${activePlanName} subscription is on ${accountEmail || 'this account'}. It works here and on nexuscut.io, and you only pay once.`
              : 'The same plans as nexuscut.io. One account covers the app and the website — if you already subscribed on the site, sign in with the same email and your plan is here.'}
          </Text>
        </View>

        {isActive ? (
          <View style={styles.successCard}>
            <Ionicons name="checkmark-circle" size={40} color="#10b981" />
            <Text style={styles.successText}>{activeSummary}</Text>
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
            <Text style={styles.sectionLabel}>SELECT A PLAN</Text>
            <View style={styles.planList}>
              {PAID_PLANS.map(plan => {
                const offering = offerings[plan.id];
                const selected = selectedTier === plan.id;
                const price = offering
                  ? `${offering.priceString} ${offering.periodLabel}`.trim()
                  : `${plan.price}${plan.period}`;
                return (
                  <TouchableOpacity
                    key={plan.id}
                    style={[styles.planCard, selected && styles.planCardSelected]}
                    activeOpacity={0.85}
                    onPress={() => {
                      setSelectedTier(plan.id);
                      setMessage(null);
                    }}
                  >
                    <View style={styles.planTopRow}>
                      <View style={styles.planNameRow}>
                        <Text style={[styles.planName, selected && styles.planNameSelected]}>{plan.name}</Text>
                        {plan.popular && (
                          <View style={styles.popularPill}>
                            <Text style={styles.popularPillText}>MOST POPULAR</Text>
                          </View>
                        )}
                      </View>
                      <Ionicons
                        name={selected ? 'radio-button-on' : 'radio-button-off'}
                        size={22}
                        color={selected ? '#10b981' : '#71717a'}
                      />
                    </View>
                    <Text style={styles.planPrice}>
                      {price}
                      {offering
                        ? ''
                        : loadingOfferings
                          ? ' · loading…'
                          : ' · unavailable in this build'}
                    </Text>
                    <Text style={styles.planDesc}>{plan.description}</Text>
                    {plan.trialDays ? (
                      <Text style={styles.planTrial}>{plan.trialDays}-day free trial</Text>
                    ) : null}
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={styles.sectionLabel}>{selectedPlan.name.toUpperCase()} INCLUDES</Text>
            {selectedPlan.features.map(feature => (
              <View key={feature} style={styles.featureItem}>
                <View style={styles.iconContainer}>
                  <Ionicons name="checkmark" size={20} color="#10b981" />
                </View>
                <Text style={styles.featureDesc}>{feature}</Text>
              </View>
            ))}

            {loadingOfferings && (
              <View style={styles.loadingRow}>
                <ActivityIndicator color="#10b981" size="small" />
                <Text style={styles.loadingText}>Loading store prices…</Text>
              </View>
            )}

            {!signedIn && <EmailSignIn onSignedIn={loadAccountState} />}

            {signedIn && !checking && !linked && (
              <Text style={styles.unavailable}>
                Your account could not be reached. Check your connection; subscriptions are hidden until it
                can be, so you are never charged for a plan we cannot apply.
              </Text>
            )}

            {signedIn && !loadingOfferings && !selectedOffering && (
              <Text style={styles.unavailable}>
                {Platform.OS === 'web'
                  ? 'Subscribe on nexuscut.io — purchases cannot be completed in the browser here.'
                  : `${selectedPlan.name} is not configured for this store build yet.`}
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
    marginBottom: 32,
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
    gap: 14,
  },
  sectionLabel: {
    color: '#71717a',
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 1.2,
    marginTop: 8,
  },
  planList: {
    gap: 12,
  },
  planCard: {
    backgroundColor: 'rgba(255,255,255,0.03)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    borderRadius: 16,
    padding: 16,
    gap: 4,
  },
  planCardSelected: {
    borderColor: '#10b981',
    backgroundColor: 'rgba(16, 185, 129, 0.09)',
  },
  planTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  planNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  planName: {
    color: '#e4e4e7',
    fontSize: 18,
    fontWeight: '800',
  },
  planNameSelected: {
    color: '#fff',
  },
  popularPill: {
    backgroundColor: '#10b981',
    borderRadius: 20,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  popularPillText: {
    color: '#022c22',
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
  planPrice: {
    color: '#fff',
    fontSize: 22,
    fontWeight: '900',
    marginTop: 2,
  },
  planDesc: {
    color: '#a1a1aa',
    fontSize: 13,
    lineHeight: 18,
  },
  planTrial: {
    color: '#34d399',
    fontSize: 12,
    fontWeight: '700',
    marginTop: 2,
  },
  featureItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: 'rgba(255,255,255,0.03)',
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.05)',
  },
  iconContainer: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(16, 185, 129, 0.1)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  featureDesc: {
    color: '#e4e4e7',
    fontSize: 14,
    lineHeight: 20,
    flex: 1,
    paddingTop: 6,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  loadingText: {
    color: '#a1a1aa',
    fontSize: 13,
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
