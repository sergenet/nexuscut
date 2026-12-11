import { supabase } from './supabase';

/**
 * Passwordless sign-in for the app.
 *
 * A customer who has only ever signed in on nexuscut.io has no password here.
 * Asking them to invent one created a second account and a second credential to
 * remember. Supabase can email a one-time code / link instead, which creates
 * their app identity from the same address; the API then links that identity
 * onto the account they already pay with (see `src/lib/accountAuth.ts`), so Pro,
 * free-export history and cloud projects are theirs immediately.
 *
 * Requires, once, in the Supabase dashboard (Authentication -> URL Configuration):
 *   - add the redirect URL `nexuscut://auth` so the emailed link can open the app
 *   - set the Site URL to `https://nexuscut.io/auth/app`. Until the scheme is on
 *     the allow-list, and on any device that ignores a custom scheme (Gmail's
 *     in-app browser, a desktop), Supabase redirects here instead, and that page
 *     forwards the session to `nexuscut://auth`
 *   - the Magic Link email template includes `{{ .Token }}`, so the email carries
 *     an 8-digit code as well as the link for people whose mail app blocks app
 *     links; the code is verified with `verifyOtp({ type: 'email' })`
 */

/** The app's own scheme, registered in app.json. */
export const AUTH_REDIRECT_URL = 'nexuscut://auth';

/**
 * The last sign-in link the OS handed us.
 *
 * A link tapped while the app is already open is delivered before the `/auth`
 * screen mounts, and `Linking.useURL()` only reports links that arrive after it
 * subscribed. Without this the callback screen would sit on its spinner forever
 * for the common case of a link opened in a running app, so the root layout
 * records every URL as it comes in and the screen reads it back.
 */
let pendingAuthUrl: string | null = null;

export function rememberAuthUrl(url: string | null | undefined): void {
  if (url) pendingAuthUrl = url;
}

export function getPendingAuthUrl(): string | null {
  return pendingAuthUrl;
}

/** True when a link actually carries a session or an error worth reporting. */
export function hasAuthPayload(url: string | null | undefined): boolean {
  return Boolean(url && /access_token|code=|error/.test(url));
}

export type AuthOutcome = { ok: true } | { ok: false; message: string };

const friendly = (message: string): string => {
  const lower = message.toLowerCase();
  if (lower.includes('rate limit') || lower.includes('too many')) {
    return 'Too many sign-in emails for this address. Wait a few minutes and try again.';
  }
  if (lower.includes('invalid') && lower.includes('token')) {
    return 'That code is not valid or has expired. Request a new one.';
  }
  if (lower.includes('expired')) {
    return 'That link has expired. Request a new one.';
  }
  if (lower.includes('network') || lower.includes('fetch')) {
    return 'Could not reach the sign-in service. Check your connection.';
  }
  // A 500 from the mail server arrives as a serialised response, not a sentence:
  // `{"status":500,"statusText":"","redirected":false,"url":"..."}`. Showing
  // that to a customer is noise, and it usually means the address cannot receive
  // mail (a typo in the domain, for instance), so say the useful thing instead.
  if (lower.includes('error sending') || lower.includes('unexpected_failure') || message.trimStart().startsWith('{')) {
    return 'We could not email that address. Check it for a typo — especially the part after the @ — and try again.';
  }
  return message;
};

const normalizeEmail = (email: string) => email.trim().toLowerCase();

/** Email a one-time code (and link) for this address. */
export async function requestEmailCode(email: string): Promise<AuthOutcome> {
  const address = normalizeEmail(email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
    return { ok: false, message: 'Enter a valid email address.' };
  }

  const { error } = await supabase.auth.signInWithOtp({
    email: address,
    options: {
      // A website customer has no app account yet; the first code creates it
      // from the same email the account is billed under.
      shouldCreateUser: true,
      emailRedirectTo: AUTH_REDIRECT_URL,
    },
  });

  return error ? { ok: false, message: friendly(error.message) } : { ok: true };
}

/** Finish signing in with the 6-digit code from the email. */
export async function verifyEmailCode(email: string, code: string): Promise<AuthOutcome> {
  const token = code.replace(/\s+/g, '');
  if (!/^\d{6,10}$/.test(token)) {
    return { ok: false, message: 'Enter the code from the email.' };
  }

  const { error } = await supabase.auth.verifyOtp({
    email: normalizeEmail(email),
    token,
    type: 'email',
  });

  return error ? { ok: false, message: friendly(error.message) } : { ok: true };
}

/**
 * Finish signing in from the link in the email.
 *
 * The link returns to `nexuscut://auth` with either a PKCE `code` or the session
 * tokens in the URL fragment, depending on the project's flow setting, so both
 * shapes are accepted.
 */
export async function completeLinkSignIn(url: string): Promise<AuthOutcome> {
  const [beforeHash, hash = ''] = url.split('#');
  const hashParams = new URLSearchParams(hash);
  const queryParams = new URLSearchParams(beforeHash.split('?')[1] ?? '');

  const failure = hashParams.get('error_description') ?? queryParams.get('error_description');
  if (failure) return { ok: false, message: friendly(failure) };

  const code = queryParams.get('code');
  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    return error ? { ok: false, message: friendly(error.message) } : { ok: true };
  }

  const accessToken = hashParams.get('access_token') ?? queryParams.get('access_token');
  const refreshToken = hashParams.get('refresh_token') ?? queryParams.get('refresh_token');
  if (!accessToken || !refreshToken) {
    return { ok: false, message: 'That link is incomplete. Request a new one.' };
  }

  const { error } = await supabase.auth.setSession({
    access_token: accessToken,
    refresh_token: refreshToken,
  });
  return error ? { ok: false, message: friendly(error.message) } : { ok: true };
}

/** Sign out of this device. A plan stays on the account and returns on the next sign-in. */
export async function signOut(): Promise<void> {
  await supabase.auth.signOut();
}
