import React from 'react';
import Handoff from './Handoff';

/**
 * Landing spot for a sign-in link that arrived at the website.
 *
 * Supabase only redirects to allow-listed URLs. Until `nexuscut://auth` is on
 * that list (Authentication -> URL Configuration -> Redirect URLs), the emailed
 * link falls back to the project's Site URL. Point the Site URL here and the
 * session is handed to the app instead of dead-ending on the web.
 *
 * It also catches links opened where a custom scheme cannot be called directly,
 * such as Gmail's in-app browser.
 */
export const metadata = {
  title: 'Open NexusCut | NexusCut',
  description: 'Finish signing in to the NexusCut app.',
  robots: { index: false, follow: false },
};

export default function AppHandoffPage() {
  return (
    <div className="min-h-screen bg-neutral-950 text-white font-sans flex flex-col items-center justify-center px-6">
      <main className="w-full max-w-lg">
        <Handoff />
      </main>
    </div>
  );
}
