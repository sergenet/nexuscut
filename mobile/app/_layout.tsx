import { Stack } from 'expo-router';
import * as Linking from 'expo-linking';
import { useEffect, useState } from 'react';
import { rememberAuthUrl } from '../lib/email-auth';
import { initializeRevenueCat, identifyBillingUser } from '../lib/revenuecat';
import { supabase } from '../lib/supabase';
import { View, ActivityIndicator } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

export default function Layout() {
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    initializeRevenueCat();

    // Record sign-in links here, at the root, because the `/auth` screen is
    // mounted after the URL event fires when the app is already running.
    void Linking.getInitialURL().then(rememberAuthUrl);
    const urlListener = Linking.addEventListener('url', ({ url }) => rememberAuthUrl(url));

    // RevenueCat identifies the buyer by their account, so the webhook grants Pro
    // on the same row the website bills. A guest has no paid store identity: an
    // anonymous store id could never be granted to anyone.
    const syncBillingIdentity = (userId: string | null) => {
      void identifyBillingUser(userId);
    };

    // Check current session
    supabase.auth.getSession().then(({ data: { session } }) => {
      setLoading(false);
      syncBillingIdentity(session?.user?.id ?? null);
    });

    // Keep the store identity in step with the auth identity, so a subscription
    // follows the account to every device they sign in on, and signing out stops
    // attributing new purchases to the account.
    const { data: authListener } = supabase.auth.onAuthStateChange((_event, session) => {
      syncBillingIdentity(session?.user?.id ?? null);
    });

    return () => {
      authListener.subscription.unsubscribe();
      urlListener.remove();
    };
  }, []);

  if (loading) {
    return (
      <View style={{ flex: 1, backgroundColor: '#000', justifyContent: 'center', alignItems: 'center' }}>
        <ActivityIndicator size="large" color="#f43f5e" />
      </View>
    );
  }

  // Show the main app
  return (
    <SafeAreaProvider>
    <Stack>
      <Stack.Screen name="index" options={{ title: 'NexusCut', headerShown: false }} />
      <Stack.Screen name="settings" options={{ title: 'Settings', headerShown: false }} />
      <Stack.Screen name="editor" options={{ headerShown: false }} />
      <Stack.Screen name="paywall" options={{ presentation: 'modal', headerShown: false }} />
      {/* Landing route for the link in a sign-in email. */}
      <Stack.Screen name="auth" options={{ headerShown: false }} />
    </Stack>
    </SafeAreaProvider>
  );
}
