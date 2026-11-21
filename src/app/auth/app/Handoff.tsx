'use client';

import { useEffect, useState } from 'react';

/**
 * The app's custom scheme, registered in mobile/app.json.
 * Kept in sync with AUTH_REDIRECT_URL in mobile/lib/email-auth.ts.
 */
const APP_SCHEME_URL = 'nexuscut://auth';

/**
 * Turn whatever Supabase appended to this page into the same payload for the app.
 *
 * Supabase returns the session in the fragment (implicit flow: `#access_token=…`)
 * and an error the same way, or hands back a PKCE `?code=`. The app's
 * completeLinkSignIn already accepts both shapes, so this forwards them
 * untouched rather than trying to interpret them here.
 */
function handoffTarget(location: Location): string | null {
  const hash = location.hash.replace(/^#/, '');
  const query = location.search.replace(/^\?/, '');
  const hashParams = new URLSearchParams(hash);
  const queryParams = new URLSearchParams(query);

  if (hashParams.has('access_token') || hashParams.has('error') || hashParams.has('error_description')) {
    return `${APP_SCHEME_URL}#${hash}`;
  }
  if (queryParams.has('code') || queryParams.has('error') || queryParams.has('error_description')) {
    return `${APP_SCHEME_URL}?${query}`;
  }
  return null;
}

export default function Handoff() {
  const [target, setTarget] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const next = handoffTarget(window.location);
    setReady(true);
    if (!next) return;

    setTarget(next);
    // Take the session out of the address bar before anything else can read it:
    // it is a live token, and analytics would log it otherwise.
    window.history.replaceState(null, '', window.location.pathname);

    // A custom scheme usually needs a user gesture the first time; if the
    // automatic attempt is ignored, the button below is the manual route.
    const timer = window.setTimeout(() => {
      window.location.href = next;
    }, 150);

    return () => window.clearTimeout(timer);
  }, []);

  if (!ready) return null;

  if (!target) {
    return (
      <div className="text-center">
        <h1 className="text-2xl font-black mb-4">This sign-in link has expired</h1>
        <p className="text-neutral-400 mb-8 max-w-md mx-auto">
          Links work once and only for a few minutes. Open NexusCut and request a new one from the sign-in
          screen.
        </p>
        <a
          href="/pricing"
          className="inline-block rounded-lg bg-[#00E0FF] px-6 py-3 font-bold text-black no-underline"
        >
          Back to NexusCut
        </a>
      </div>
    );
  }

  return (
    <div className="text-center">
      <h1 className="text-2xl font-black mb-4">Opening NexusCut</h1>
      <p className="text-neutral-400 mb-8 max-w-md mx-auto">
        Your sign-in is ready. If the app did not open by itself, tap the button below.
      </p>
      <a
        href={target}
        className="inline-block rounded-lg bg-[#00E0FF] px-6 py-3 font-bold text-black no-underline"
      >
        Open NexusCut
      </a>
    </div>
  );
}
