import React from 'react';
import Navigation from '@/components/Navigation';
import Footer from '@/components/Footer';
import { socialFor } from '@/lib/social';

export const metadata = {
  openGraph: socialFor('/delete-account'),
  title: 'Delete Your Account | NexusCut',
  description:
    'How to permanently delete your NexusCut account and the data associated with it, including saved projects.',
  alternates: { canonical: '/delete-account' },
};

const SUPPORT_EMAIL = 'support@nexuscut.io';

export default function DeleteAccountPage() {
  const mailto = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('Delete my account')}&body=${encodeURIComponent(
    'Please delete my NexusCut account and all data associated with it.\n\nAccount email: '
  )}`;

  return (
    <div className="min-h-screen bg-neutral-950 text-white font-sans flex flex-col">
      <Navigation />
      <main className="flex-grow pt-32 pb-24 px-6 max-w-4xl mx-auto w-full">
        <h1 className="text-4xl md:text-5xl font-black mb-8">Delete your account</h1>
        <div className="prose prose-invert prose-lg text-neutral-300">
          <p>
            You can delete your NexusCut account and everything attached to it at any time. Deletion is
            permanent and cannot be undone.
          </p>

          <h2>Delete it yourself in the app</h2>
          <ol>
            <li>Open NexusCut and sign in.</li>
            <li>Go to <strong>Settings</strong>.</li>
            <li>Scroll to the <strong>Account</strong> section and tap <strong>Delete Account</strong>.</li>
            <li>Confirm the prompt. Your account is removed immediately.</li>
          </ol>

          <h2>What gets deleted</h2>
          <ul>
            <li>Your NexusCut account itself, including your email address and password.</li>
            <li>Every project you saved to the cloud, including its title and edit timeline.</li>
            <li>All active sessions, so any device signed into the account is signed out.</li>
          </ul>

          <h2>What is not affected</h2>
          <ul>
            <li>
              Video and audio files you imported, edited and exported. These are processed temporarily on
              our render servers and deleted once your export finishes; we never keep a library of your
              footage.
            </li>
            <li>
              Any file already saved to your own device or shared to another app. Deleting your account
              cannot reach those, and you would remove them on the device itself.
            </li>
            <li>
              A subscription bought in the app. It is billed by Google Play (or the App Store), not by us,
              so deleting your account does not cancel it and you would keep being charged. Cancel it in
              the store&apos;s subscription settings first.
            </li>
          </ul>

          <h2>How long it takes</h2>
          <p>
            Deletion in the app takes effect immediately. Data held in encrypted backups expires on our
            normal backup rotation within 30 days.
          </p>

          <h2>If you cannot sign in</h2>
          <p>
            Email us from the address on the account and we will delete it for you. We may ask you to
            confirm you control the mailbox so we do not delete an account on someone else&apos;s request.
          </p>
          <p>
            <a
              href={mailto}
              className="inline-block rounded-lg bg-[#00E0FF] px-6 py-3 font-bold text-black no-underline"
            >
              Email {SUPPORT_EMAIL}
            </a>
          </p>
          <p>
            We reply to deletion requests within 30 days, and normally within two business days.
          </p>
        </div>
      </main>
      <Footer />
    </div>
  );
}
