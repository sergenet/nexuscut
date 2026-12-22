import { useState } from 'react';
import { View, Text, StyleSheet, TextInput, TouchableOpacity, ActivityIndicator, Linking, Platform } from 'react-native';
import * as IntentLauncher from 'expo-intent-launcher';
import { requestEmailCode, verifyEmailCode } from '../lib/email-auth';
import { supabase } from '../lib/supabase';

/**
 * Sign in with the email address the customer already uses on nexuscut.io.
 *
 * No password is created: the first email signs them into the account they
 * already have, so one plan and one history cover the app and the website.
 *
 * The email carries a sign-in LINK and a code, because the project sends auth
 * mail through its own SMTP server and the Magic Link template includes
 * `{{ .Token }}`. The link is still the primary action: tapping it opens this
 * app already signed in, while the code exists for people whose mail app will
 * not hand a link to the app. The code field therefore stays behind "Enter a
 * code instead" — it is a fallback, not the expected path.
 */

/**
 * Hand the customer to their mail app, on the inbox rather than a blank draft.
 *
 * Two Android facts shape this. `mailto:` always reaches the right app, but it
 * opens a NEW MESSAGE draft — the customer then has to back out to find the
 * email, which reads as a broken button. Meanwhile there is no public
 * "default mail app" query, and `CATEGORY_APP_EMAIL` only offers the apps that
 * registered for it (Yahoo Mail, for one, does not), so a chooser can omit the
 * very app the customer uses.
 *
 * The domain of the address they are signing in with settles it: a @yahoo.com
 * customer's mail app is Yahoo Mail, a @gmail.com customer's is Gmail. Launching
 * that app's own launcher activity lands on its inbox. Anything else falls back
 * to `mailto:` and the system default.
 *
 * An earlier version sent an `intent://...;end` URI. Android only understands
 * those through `Intent.parseUri`, which the React Native bridge never calls,
 * so the URL resolved to nothing and the button was inert — it must never go
 * back.
 */
const MAIL_APP_PACKAGES: { domains: string[]; packageName: string }[] = [
  { domains: ['gmail.com', 'googlemail.com'], packageName: 'com.google.android.gm' },
  { domains: ['yahoo.com', 'ymail.com', 'rocketmail.com'], packageName: 'com.yahoo.mobile.client.android.mail' },
  { domains: ['outlook.com', 'hotmail.com', 'live.com', 'msn.com'], packageName: 'com.microsoft.office.outlook' },
];

/** True when a mail app took the request. */
async function openMailApp(email: string): Promise<boolean> {
  if (Platform.OS === 'android') {
    const domain = email.trim().toLowerCase().split('@')[1] ?? '';
    const known = MAIL_APP_PACKAGES.find(app => app.domains.includes(domain));

    if (known) {
      try {
        // openApplication launches the app's own launcher activity — the same one
        // its home-screen icon fires — so it opens on the inbox, not a draft.
        // It throws when the app is missing or not visible to us; that visibility
        // is declared in plugins/withMailAppQueries.js.
        IntentLauncher.openApplication(known.packageName);
        return true;
      } catch {
        // Not installed here (or hidden): fall back to the system default.
      }
    }
  }

  const fallbacks = Platform.OS === 'ios' ? ['message://', 'mailto:'] : ['mailto:'];
  for (const url of fallbacks) {
    try {
      await Linking.openURL(url);
      return true;
    } catch {
      // Not handled on this device: try the next shape.
    }
  }
  return false;
}

export default function EmailSignIn({ onSignedIn }: { onSignedIn?: () => void | Promise<void> }) {
  const [step, setStep] = useState<'email' | 'sent' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [usePassword, setUsePassword] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mailAppMissing, setMailAppMissing] = useState(false);

  const sendCode = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const outcome = await requestEmailCode(email);
    setBusy(false);

    if (!outcome.ok) {
      setError(outcome.message);
      return;
    }
    setStep('sent');
  };

  const submitCode = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const outcome = await verifyEmailCode(email, code);
    setBusy(false);

    if (!outcome.ok) {
      setError(outcome.message);
      return;
    }
    await onSignedIn?.();
  };

  const signInWithPassword = async () => {
    if (busy) return;
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !password) {
      setError('Enter your email address and password.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email: normalizedEmail,
        password,
      });
      if (signInError) {
        setError('Incorrect email or password. You can also use an email sign-in link.');
        return;
      }
      await onSignedIn?.();
    } catch {
      setError('Could not sign in. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.card}>
      <Text style={styles.title}>Sign in with your email</Text>

      {usePassword ? (
        <>
          <Text style={styles.hint}>
            Sign in with the email address and password for your nexuscut.io account.
          </Text>
          <TextInput
            style={styles.input}
            placeholder="you@example.com"
            placeholderTextColor="#71717a"
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            editable={!busy}
            onSubmitEditing={signInWithPassword}
          />
          <TextInput
            style={styles.input}
            placeholder="Password"
            placeholderTextColor="#71717a"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            editable={!busy}
            onSubmitEditing={signInWithPassword}
          />
          <TouchableOpacity style={styles.button} onPress={signInWithPassword} disabled={busy} activeOpacity={0.85}>
            {busy ? (
              <ActivityIndicator color="#022c22" />
            ) : (
              <Text style={styles.buttonText}>Sign in</Text>
            )}
          </TouchableOpacity>
          <View style={styles.linkRow}>
            <TouchableOpacity onPress={() => { setUsePassword(false); setError(null); }}>
              <Text style={styles.link}>Email me a sign-in link instead</Text>
            </TouchableOpacity>
          </View>
        </>
      ) : step === 'email' && (
        <>
          <Text style={styles.hint}>
            Use the address you use on nexuscut.io. We email you a sign-in link — tapping it opens this app
            already signed in, and your plan works in both places.
          </Text>
          <TextInput
            style={styles.input}
            placeholder="you@example.com"
            placeholderTextColor="#71717a"
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            editable={!busy}
            onSubmitEditing={sendCode}
          />
          <TouchableOpacity style={styles.button} onPress={sendCode} disabled={busy} activeOpacity={0.85}>
            {busy ? (
              <ActivityIndicator color="#022c22" />
            ) : (
              <Text style={styles.buttonText}>Email me a sign-in link</Text>
            )}
          </TouchableOpacity>
          <View style={styles.linkRow}>
            <TouchableOpacity onPress={() => { setUsePassword(true); setError(null); }}>
              <Text style={styles.link}>Use password instead</Text>
            </TouchableOpacity>
          </View>
        </>
      )}

      {step === 'sent' && (
        <>
          <Text style={styles.sentTitle}>Check your email</Text>
          <Text style={styles.hint}>
            We sent a sign-in link to {email.trim().toLowerCase()}. Open it on this phone and tap the link —
            the app opens by itself, already signed in.
          </Text>
          <TouchableOpacity
            style={styles.button}
            onPress={async () => setMailAppMissing(!(await openMailApp(email)))}
            activeOpacity={0.85}
          >
            <Text style={styles.buttonText}>Open my email</Text>
          </TouchableOpacity>
          {mailAppMissing && (
            <Text style={styles.hint}>
              This device did not accept the request. Open your mail app from the home screen — the
              link will still work.
            </Text>
          )}
          <View style={styles.linkRow}>
            <TouchableOpacity onPress={() => { setStep('code'); setError(null); }}>
              <Text style={styles.link}>Enter a code instead</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={sendCode} disabled={busy}>
              <Text style={styles.link}>Send again</Text>
            </TouchableOpacity>
          </View>
          <Text style={styles.hint}>
            The email has both the link and a code. Use whichever is easier — each works once, and both
            stay valid for a day.
          </Text>
        </>
      )}

      {step === 'code' && (
        <>
          <Text style={styles.hint}>
            Enter the code shown in the sign-in email, under the button.
          </Text>
          <TextInput
            style={[styles.input, styles.codeInput]}
            placeholder="Code from the email"
            placeholderTextColor="#71717a"
            value={code}
            onChangeText={setCode}
            keyboardType="number-pad"
            maxLength={10}
            editable={!busy}
            onSubmitEditing={submitCode}
          />
          <TouchableOpacity style={styles.button} onPress={submitCode} disabled={busy} activeOpacity={0.85}>
            {busy ? <ActivityIndicator color="#022c22" /> : <Text style={styles.buttonText}>Sign in</Text>}
          </TouchableOpacity>
          <View style={styles.linkRow}>
            <TouchableOpacity onPress={() => { setStep('sent'); setCode(''); setError(null); }}>
              <Text style={styles.link}>Use the link instead</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => { setStep('email'); setCode(''); setError(null); }}>
              <Text style={styles.link}>Change email</Text>
            </TouchableOpacity>
          </View>
        </>
      )}

      {error && <Text style={styles.error}>{error}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: 'rgba(255,255,255,0.03)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    borderRadius: 16,
    padding: 16,
    gap: 12,
  },
  title: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
  },
  sentTitle: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '800',
  },
  hint: {
    color: '#a1a1aa',
    fontSize: 13,
    lineHeight: 19,
  },
  input: {
    backgroundColor: 'rgba(0,0,0,0.4)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: '#fff',
    fontSize: 15,
  },
  codeInput: {
    letterSpacing: 8,
    fontSize: 20,
    textAlign: 'center',
    fontWeight: '700',
  },
  button: {
    backgroundColor: '#10b981',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
  },
  buttonText: {
    color: '#022c22',
    fontWeight: '800',
    fontSize: 15,
  },
  linkRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  link: {
    color: '#10b981',
    fontSize: 13,
    fontWeight: '600',
  },
  error: {
    color: '#fbbf24',
    fontSize: 13,
    lineHeight: 18,
  },
});
