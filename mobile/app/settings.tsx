import { View, Text, StyleSheet, TouchableOpacity, Switch, ScrollView, Alert, Linking, ActivityIndicator } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '../lib/supabase';
import { fetchExportAllowance, apiBase, type ExportAllowance } from '../lib/export-allowance';
import { manageStoreSubscription } from '../lib/revenuecat';
import { planNameForTier } from '../lib/plans';
import { useState, useEffect, useCallback } from 'react';
import type { ComponentProps } from 'react';

type OptionRowProps = {
  icon: ComponentProps<typeof Ionicons>['name'];
  title: string;
  value?: boolean;
  onValueChange?: (value: boolean) => void;
  isToggle?: boolean;
  onPress?: () => void;
};

function OptionRow({ icon, title, value = false, onValueChange, isToggle = true, onPress }: OptionRowProps) {
  return <TouchableOpacity style={styles.optionRow} disabled={isToggle} onPress={onPress} activeOpacity={0.7}>
    <View style={styles.optionLeft}>
      <Ionicons name={icon} size={24} color="#a1a1aa" style={styles.optionIcon} />
      <Text style={styles.optionTitle}>{title}</Text>
    </View>
    {isToggle ? <Switch value={value} onValueChange={onValueChange} trackColor={{ false: '#3f3f46', true: '#10b981' }} thumbColor="#fff" /> : <Ionicons name="chevron-forward" size={20} color="#a1a1aa" />}
  </TouchableOpacity>;
}

export default function Settings() {
  const router = useRouter();
  const [isDarkMode, setIsDarkMode] = useState(true);
  const [highQualityExport, setHighQualityExport] = useState(true);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [allowance, setAllowance] = useState<ExportAllowance | null>(null);
  const [billingLoading, setBillingLoading] = useState(true);
  const [billingError, setBillingError] = useState(false);

  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (user) setUserEmail(user.email ?? null);
    });
  }, []);

  const refreshBilling = useCallback(async () => {
    setBillingLoading(true);
    setBillingError(false);
    const next = await fetchExportAllowance();
    setAllowance(next);
    setBillingError(next === null);
    setBillingLoading(false);
  }, []);

  // Re-check whenever the screen gains focus, so a plan bought on the website
  // or in the other mobile app shows up without reinstalling or signing out.
  useFocusEffect(
    useCallback(() => {
      void refreshBilling();
    }, [refreshBilling])
  );

  const planName = planNameForTier(allowance?.planTier);
  const billedVia =
    allowance?.isPro !== true
      ? 'No active subscription'
      : allowance?.billingSource === 'revenuecat'
        ? 'Billed through the app store'
        : allowance?.billingSource === 'stripe'
          ? 'Billed on nexuscut.io'
          : 'Paid plan active';

  const performDeleteAccount = async () => {
    if (isDeleting) return;
    setIsDeleting(true);
    try {
      // Backed by the SECURITY DEFINER function in supabase/delete-account.sql,
      // which can only ever delete the caller's own account.
      const { error } = await supabase.rpc('delete_account');
      if (error) throw error;
      await supabase.auth.signOut();
      Alert.alert('Account deleted', 'Your account and cloud projects have been removed.');
    } catch (error) {
      Alert.alert(
        'Could not delete account',
        error instanceof Error
          ? error.message
          : 'Please email support@nexuscut.io and we will delete it for you.'
      );
    } finally {
      setIsDeleting(false);
    }
  };

  /**
   * Where an existing plan can be cancelled: the store's own subscription screen
   * for a purchase made here, the website's billing portal otherwise.
   */
  const openPlanManager = async (allowance: Awaited<ReturnType<typeof fetchExportAllowance>>) => {
    if (allowance?.billingSource === 'revenuecat' && (await manageStoreSubscription())) return;
    await Linking.openURL(`${apiBase() || 'https://nexuscut.io'}/account`);
  };

  /**
   * Deleting the account is not a cancellation.
   *
   * The subscription lives with Google Play or Stripe, not with this account, so
   * removing the account leaves the renewal running: the customer keeps being
   * charged, and nothing is left holding the plan. That is worth stopping, but
   * not by making deletion impossible — a store reviewer must be able to delete
   * from inside the app, so "delete anyway" stays available after the warning.
   */
  const handleDeleteAccount = async () => {
    const allowance = await fetchExportAllowance();

    if (allowance?.isPro) {
      const viaStore = allowance.billingSource === 'revenuecat';
      Alert.alert(
        'Subscription still active',
        `Your plan was bought through ${
          viaStore ? 'Google Play' : 'nexuscut.io'
        }, and deleting your NexusCut account will not cancel it — you would keep being charged. Cancel it first, then delete the account.`,
        [
          { text: 'Manage subscription', onPress: () => void openPlanManager(allowance) },
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Delete anyway',
            style: 'destructive',
            onPress: () =>
              Alert.alert(
                'Delete without cancelling?',
                `You will keep being charged by ${
                  viaStore ? 'Google Play' : 'nexuscut.io'
                } until you cancel the subscription yourself.`,
                [
                  { text: 'Keep my account', style: 'cancel' },
                  { text: 'Delete', style: 'destructive', onPress: () => void performDeleteAccount() },
                ]
              ),
          },
        ]
      );
      return;
    }

    Alert.alert(
      'Delete account?',
      'This permanently deletes your account and every project you saved to the cloud. It cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => void performDeleteAccount() },
      ]
    );
  };

  /**
   * Send the customer to wherever their plan can be changed. Only an account
   * with no plan sees the paywall.
   */
  const handleManageSubscription = async () => {
    const allowance = await fetchExportAllowance();

    if (allowance?.isPro) {
      await openPlanManager(allowance);
      return;
    }
    router.push('/paywall');
  };

  const handleLogout = async () => {
    // Store purchases are tied to the account, so signing out also drops the
    // store identity back to anonymous. A plan bought while signed in stays on
    // the account: signing in again on any device brings it back.
    await supabase.auth.signOut();
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={24} color="#fff" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Settings</Text>
        <View style={styles.backBtn} />
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        
        {/* Profile Card */}
        <View style={styles.profileCard}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{userEmail ? userEmail[0].toUpperCase() : 'U'}</Text>
          </View>
          <View style={styles.profileInfo}>
            <Text style={styles.profileName}>{userEmail ? userEmail.split('@')[0] : 'Nexus User'}</Text>
            <Text style={styles.profileEmail}>{userEmail || 'Free Plan'}</Text>
          </View>
          <TouchableOpacity style={styles.upgradeBtn} onPress={() => router.push('/paywall')}>
            <Text style={styles.upgradeBtnText}>Upgrade</Text>
          </TouchableOpacity>
        </View>

        {/* Settings Groups */}
        <View style={styles.group}>
          <Text style={styles.groupTitle}>Preferences</Text>
          <View style={styles.groupCard}>
            <OptionRow icon="moon" title="Dark Mode" value={isDarkMode} onValueChange={setIsDarkMode} />
            <View style={styles.divider} />
            <OptionRow icon="videocam" title="High-quality export preference" value={highQualityExport} onValueChange={setHighQualityExport} />
          </View>
        </View>

        <View style={styles.group}>
          <Text style={styles.groupTitle}>Billing</Text>
          <View style={styles.groupCard}>
            <View style={styles.billingRow}>
              <View style={styles.optionLeft}>
                <Ionicons name="card" size={24} color="#a1a1aa" style={styles.optionIcon} />
                <View>
                  <Text style={styles.optionTitle}>Current plan</Text>
                  <Text style={styles.billingDetail}>
                    {billingLoading ? 'Checking your plan…' : billingError ? 'Could not check billing status' : `${planName} · ${billedVia}`}
                  </Text>
                </View>
              </View>
              {allowance?.isPro ? (
                <View style={styles.planBadge}>
                  <Text style={styles.planBadgeText}>{planName}</Text>
                </View>
              ) : null}
            </View>
            <View style={styles.divider} />
            <TouchableOpacity
              style={styles.optionRow}
              activeOpacity={0.7}
              disabled={billingLoading}
              onPress={() => void refreshBilling()}
            >
              <View style={styles.optionLeft}>
                <Ionicons name="refresh" size={24} color="#a1a1aa" style={styles.optionIcon} />
                <Text style={styles.optionTitle}>Check billing status</Text>
              </View>
              {billingLoading ? (
                <ActivityIndicator color="#10b981" size="small" />
              ) : (
                <Ionicons name="chevron-forward" size={20} color="#a1a1aa" />
              )}
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.group}>
          <Text style={styles.groupTitle}>Account</Text>
          <View style={styles.groupCard}>
            <OptionRow icon="person" title="Edit Profile" isToggle={false} />
            <View style={styles.divider} />
            <OptionRow icon="card" title="Manage Subscription" isToggle={false} onPress={handleManageSubscription} />
            <View style={styles.divider} />
            <OptionRow icon="help-circle" title="Help & Support" isToggle={false} />
            <View style={styles.divider} />
            <OptionRow
              icon="trash"
              title={isDeleting ? 'Deleting account…' : 'Delete Account'}
              isToggle={false}
              onPress={isDeleting ? undefined : () => void handleDeleteAccount()}
            />
          </View>
        </View>

        {/* Logout */}
        <TouchableOpacity style={styles.logoutBtn} onPress={handleLogout}>
          <Text style={styles.logoutText}>Log Out</Text>
        </TouchableOpacity>

      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#09090b', // Zinc-950
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 60,
    paddingBottom: 20,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.05)',
  },
  backBtn: {
    width: 40,
    height: 40,
    justifyContent: 'center',
  },
  headerTitle: {
    color: '#fff',
    fontSize: 18,
    fontWeight: '700',
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 40,
  },
  profileCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.03)',
    padding: 16,
    borderRadius: 16,
    marginBottom: 32,
  },
  avatar: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#10b981',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 16,
  },
  avatarText: {
    color: '#022c22',
    fontSize: 24,
    fontWeight: '800',
  },
  profileInfo: {
    flex: 1,
  },
  profileName: {
    color: '#fff',
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 2,
  },
  profileEmail: {
    color: '#a1a1aa',
    fontSize: 14,
  },
  upgradeBtn: {
    backgroundColor: 'rgba(16, 185, 129, 0.1)',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 100,
  },
  upgradeBtnText: {
    color: '#10b981',
    fontWeight: '700',
    fontSize: 14,
  },
  group: {
    marginBottom: 24,
  },
  groupTitle: {
    color: '#71717a', // Zinc-500
    fontSize: 13,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: 8,
    paddingHorizontal: 8,
  },
  groupCard: {
    backgroundColor: 'rgba(255,255,255,0.03)',
    borderRadius: 16,
    overflow: 'hidden',
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 16,
  },
  optionLeft: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  optionIcon: {
    marginRight: 12,
  },
  optionTitle: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '500',
  },
  billingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 16,
  },
  billingDetail: {
    color: '#a1a1aa',
    fontSize: 13,
    marginTop: 3,
  },
  planBadge: {
    backgroundColor: 'rgba(16, 185, 129, 0.12)',
    borderRadius: 100,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  planBadgeText: {
    color: '#10b981',
    fontSize: 12,
    fontWeight: '800',
  },
  divider: {
    height: 1,
    backgroundColor: 'rgba(255,255,255,0.05)',
    marginLeft: 52,
  },
  logoutBtn: {
    marginTop: 16,
    padding: 16,
    backgroundColor: 'rgba(244, 63, 94, 0.1)', // Rose with opacity
    borderRadius: 16,
    alignItems: 'center',
  },
  logoutText: {
    color: '#f43f5e', // Rose-500
    fontWeight: '700',
    fontSize: 16,
  },
});
