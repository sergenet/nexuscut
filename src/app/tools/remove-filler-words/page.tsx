import type { Metadata } from 'next';
import React from 'react';
import Link from 'next/link';
import Navigation from '@/components/Navigation';
import Footer from '@/components/Footer';
import { ArrowRight, RotateCcw, Scissors, Sparkles, VolumeX } from 'lucide-react';

export const metadata: Metadata = {
  title: 'Remove Filler Words & Silence from Video Online (Free AI Tool) | NexusCut',
  description:
    'Automatically cut dead-air pauses and remove filler words ("um", "uh", "like", repeated takes) from your talking-head videos in the browser with Smart Cut and Nexus ScriptCut.',
  alternates: { canonical: 'https://nexuscut.io/tools/remove-filler-words' },
  openGraph: {
    title: 'Remove Filler Words & Silence from Video Online | NexusCut',
    description:
      'Cut awkward pauses, filler words, and repeated takes in minutes right in your browser — with reversible text-based timeline edits.',
    url: 'https://nexuscut.io/tools/remove-filler-words',
    type: 'website',
  },
};

const steps = [
  {
    icon: VolumeX,
    title: 'Smart Cut removes awkward silence',
    text: 'Run one-click Smart Cut on your talking-head clip to detect silent gaps and tighten pacing automatically without manually scrubbing every breath.',
  },
  {
    icon: Sparkles,
    title: 'ScriptCut flags filler words & retakes',
    text: 'Generate Auto Captions, then open Nexus ScriptCut to highlight "um", "uh", "basically", "like" (plus Japanese fillers like えーと / あのー) and repeated phrases.',
  },
  {
    icon: Scissors,
    title: 'Edit video by clicking words',
    text: 'Review every suggested cut before applying — toggle any word on or off so you stay in full control of how natural the rhythm sounds.',
  },
  {
    icon: RotateCcw,
    title: '100% reversible timeline edits',
    text: 'Every cut maps directly onto your multi-track timeline. Press Undo anytime to restore the full clip, then export crisp MP4 in 9:16, 16:9, or 1:1.',
  },
];

const faqs = [
  {
    q: 'How does NexusCut remove "um", "uh", and repeated takes from a video?',
    a: 'First generate word-timed Auto Captions from your clip. Then open Nexus ScriptCut to automatically highlight filler words and immediately repeated words or phrases. Click "Apply reversible cuts" and NexusCut trims those exact timestamps directly on your timeline.',
  },
  {
    q: 'Can I remove silent pauses without paying for Descript?',
    a: 'Yes. Smart Cut analyzes your clip audio directly in the browser to split out dead-air silence, and NexusCut gives you 10 free exports per month so you can test the workflow before upgrading.',
  },
  {
    q: 'Will deleting words accidentally ruin my original video file?',
    a: 'No. All cuts are non-destructive timeline edits — your original video file stays untouched and a single click on Undo restores any cut immediately.',
  },
  {
    q: 'Does it work on vertical Shorts, Reels, and podcasts?',
    a: 'Yes. You can switch between 9:16 vertical, 16:9 horizontal, and 1:1 square at any time and keep your word-by-word captions automatically synced after every cut.',
  },
];

const jsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'SoftwareApplication',
      name: 'NexusCut Filler Word & Silence Remover',
      applicationCategory: 'MultimediaApplication',
      operatingSystem: 'Web, iOS, Android',
      url: 'https://nexuscut.io/tools/remove-filler-words',
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    },
    {
      '@type': 'FAQPage',
      mainEntity: faqs.map((item) => ({
        '@type': 'Question',
        name: item.q,
        acceptedAnswer: { '@type': 'Answer', text: item.a },
      })),
    },
  ],
};

export default function RemoveFillerWordsPage() {
  return (
    <div className="min-h-screen bg-gray-950 text-white flex flex-col font-sans">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <Navigation />
      <main className="flex-grow pt-32 pb-20 px-4 md:px-8 max-w-5xl mx-auto w-full">
        <section className="text-center max-w-3xl mx-auto">
          <span className="inline-flex items-center rounded-full border border-violet-400/30 bg-violet-500/10 px-3 py-1 text-xs font-bold uppercase tracking-wide text-violet-300">
            Smart Cut + Nexus ScriptCut
          </span>
          <h1 className="mt-5 text-4xl md:text-6xl font-extrabold tracking-tight">
            Remove Filler Words &amp; Silence <span className="text-transparent bg-clip-text bg-gradient-to-r from-violet-400 to-indigo-400">in One Click</span>
          </h1>
          <p className="mt-6 text-xl text-gray-400 leading-relaxed">
            Tighten talking-head videos, YouTube Shorts, and Reels fast. Cut dead air automatically with Smart Cut, then delete &ldquo;um&rdquo;, &ldquo;uh&rdquo;, and repeated takes by clicking words in your transcript.
          </p>
          <div className="mt-9 flex flex-col sm:flex-row justify-center gap-3">
            <Link
              href="/editor"
              className="inline-flex items-center justify-center gap-2 rounded-full bg-violet-600 px-7 py-4 text-lg font-bold text-white transition-colors hover:bg-violet-500 shadow-lg shadow-violet-600/25"
            >
              Clean Up a Video Now <ArrowRight className="w-5 h-5" />
            </Link>
            <Link
              href="/compare/descript-alternative"
              className="inline-flex items-center justify-center rounded-full border border-neutral-700 px-7 py-4 text-lg font-bold text-neutral-200 transition-colors hover:bg-white/5"
            >
              Compare vs. Descript
            </Link>
          </div>
        </section>

        <section className="mt-20 grid gap-5 md:grid-cols-2">
          {steps.map(({ icon: Icon, title, text }, index) => (
            <article key={title} className="rounded-2xl border border-gray-800 bg-gray-900/90 p-6 flex gap-4">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-violet-500/15 text-violet-300">
                <Icon className="h-5 w-5" />
              </div>
              <div>
                <span className="text-xs font-bold uppercase tracking-wide text-violet-300">Step {index + 1}</span>
                <h2 className="mt-1 text-lg font-bold text-white">{title}</h2>
                <p className="mt-2 text-sm leading-6 text-gray-400">{text}</p>
              </div>
            </article>
          ))}
        </section>

        <section className="mt-16">
          <h2 className="text-2xl md:text-3xl font-extrabold text-white mb-6">Frequently Asked Questions</h2>
          <div className="space-y-4">
            {faqs.map((item) => (
              <div key={item.q} className="rounded-2xl border border-gray-800 bg-gray-900/70 p-6">
                <h3 className="text-lg font-bold text-white">{item.q}</h3>
                <p className="mt-2 text-sm leading-6 text-gray-400">{item.a}</p>
              </div>
            ))}
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
