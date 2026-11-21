import { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ActivityIndicator, TouchableOpacity } from 'react-native';
import { useRouter } from 'expo-router';
import * as Linking from 'expo-linking';
import { completeLinkSignIn, getPendingAuthUrl, hasAuthPayload } from '../lib/email-auth';

/**
 * Landing route for the link in the sign-in email (`nexuscut://auth`).
 *
 * The link carries a session rather than a password, so the app signs the
 * customer straight into their existing account. If the link is stale or the
 * mail app stripped part of it, this says so instead of failing silently.
 */
export default function AuthLink() {
  const router = useRouter();
  const url = Linking.useURL();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // A link tapped while the app is already open is delivered before this
    // screen mounts, so prefer the URL the root layout recorded over the one
    // this screen subscribed to.
    const link = hasAuthPayload(url) ? url : getPendingAuthUrl();

    // Only handle our own sign-in callback; this screen can be reached with no
    // payload when the app is opened from a plain deep link.
    if (!hasAuthPayload(link)) {
      router.replace('/editor');
      return;
    }

    let active = true;
    completeLinkSignIn(link as string).then(outcome => {
      if (!active) return;
      if (outcome.ok) router.replace('/editor');
      else setError(outcome.message);
    });

    return () => {
      active = false;
    };
  }, [url, router]);

  return (
    <View style={styles.container}>
      {error ? (
        <>
          <Text style={styles.title}>This link did not work</Text>
          <Text style={styles.body}>{error}</Text>
          <TouchableOpacity style={styles.button} onPress={() => router.replace('/editor')} activeOpacity={0.85}>
            <Text style={styles.buttonText}>Back to the editor</Text>
          </TouchableOpacity>
        </>
      ) : (
        <>
          <ActivityIndicator size="large" color="#10b981" />
          <Text style={styles.body}>Signing you in…</Text>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#09090b',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    gap: 16,
  },
  title: {
    color: '#fff',
    fontSize: 20,
    fontWeight: '800',
    textAlign: 'center',
  },
  body: {
    color: '#a1a1aa',
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
  },
  button: {
    backgroundColor: '#10b981',
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 24,
    minHeight: 48,
    justifyContent: 'center',
  },
  buttonText: {
    color: '#022c22',
    fontWeight: '800',
    fontSize: 15,
  },
});
