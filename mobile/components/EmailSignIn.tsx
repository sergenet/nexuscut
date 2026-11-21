import { useState } from 'react';
import { View, Text, StyleSheet, TextInput, TouchableOpacity, ActivityIndicator } from 'react-native';
import { requestEmailCode, verifyEmailCode } from '../lib/email-auth';

/**
 * Sign in with the email address the customer already uses on nexuscut.io.
 *
 * No password is created: the first email signs them into the account they
 * already have, so one plan and one history cover the app and the website.
 */
export default function EmailSignIn({ onSignedIn }: { onSignedIn?: () => void | Promise<void> }) {
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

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
    setMessage(
      `Check ${email.trim().toLowerCase()}. That email is your account — if you are new here, signing in creates one, with no password to remember.`
    );
    setStep('code');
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

  return (
    <View style={styles.card}>
      <Text style={styles.title}>Sign in with your email</Text>
      <Text style={styles.hint}>
        Use the address you use on nexuscut.io. We email a one-time code — no new password to remember, and
        your plan works in both places.
      </Text>

      {step === 'email' ? (
        <>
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
              <Text style={styles.buttonText}>Email me a sign-in code</Text>
            )}
          </TouchableOpacity>
        </>
      ) : (
        <>
          <TextInput
            style={[styles.input, styles.codeInput]}
            placeholder="6-digit code"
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
            <TouchableOpacity onPress={() => { setStep('email'); setCode(''); setError(null); }}>
              <Text style={styles.link}>Change email</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={sendCode} disabled={busy}>
              <Text style={styles.link}>Send a new code</Text>
            </TouchableOpacity>
          </View>
          <Text style={styles.hint}>
            Tap the link in the email if it is easier — it opens this app. If the email shows a code, enter it
            above.
          </Text>
        </>
      )}

      {message && <Text style={styles.message}>{message}</Text>}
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
  message: {
    color: '#a1a1aa',
    fontSize: 12,
    lineHeight: 17,
  },
  error: {
    color: '#fbbf24',
    fontSize: 13,
    lineHeight: 18,
  },
});
