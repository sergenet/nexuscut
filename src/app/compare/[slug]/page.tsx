import React from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import Navigation from '@/components/Navigation';
import Footer from '@/components/Footer';
import { CheckCircle2, MinusCircle, ArrowRight, Sparkles } from 'lucide-react';
import { COMPARE_PAGES, getComparePageBySlug } from '@/lib/comparePages';
import { socialFor } from '@/lib/social';
import editorShot from '@/assets/compare/editor.png';
import captionsShot from '@/assets/compare/captions.png';
import scriptcutShot from '@/assets/compare/scriptcut.png';

const SCREENSHOTS = {
  editor: editorShot,
  captions: captionsShot,
  scriptcut: scriptcutShot,
} as const;

export function generateStaticParams() {
  return COMPARE_PAGES.map((page) => ({ slug: page.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const data = getComparePageBySlug(slug);
  if (!data) return {};

  const path = `/compare/${data.slug}`;
  return {
    alternates: { canonical: path },
    title: data.metaTitle,
    description: data.metaDescription,
    openGraph: {
      ...socialFor(path),
      title: data.metaTitle,
      description: data.metaDescription,
    },
  };
}

export default async function CompareAlternativePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const data = getComparePageBySlug(slug);
  if (!data) notFound();

  const faqJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: data.faqs.map(({ q, a }) => ({
      '@type': 'Question',
      name: q,
      acceptedAnswer: { '@type': 'Answer', text: a },
    })),
  };

  const otherComparisons = COMPARE_PAGES.filter((p) => p.slug !== data.slug);
  const screenshot = SCREENSHOTS[data.screenshotKey];

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 flex flex-col font-sans">
      <Navigation />

      <main className="flex-grow">
        <section className="pt-32 pb-14 px-6">
          <div className="max-w-3xl mx-auto text-center">
            <p className="text-sm font-black uppercase tracking-[0.2em] text-indigo-400">
              {data.badge}
            </p>
            <h1 className="mt-4 text-4xl md:text-6xl font-black tracking-tight leading-tight">
              {data.h1}
            </h1>
            <p className="mt-6 text-lg text-neutral-400 leading-relaxed">{data.intro}</p>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
              <Link
                href="/editor"
                className="inline-flex items-center gap-2 rounded-full bg-indigo-600 px-7 py-3.5 text-base font-bold text-white shadow-[0_0_35px_-10px_rgba(79,70,229,0.6)] transition-all hover:bg-indigo-500"
              >
                Try NexusCut Free <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href="/pricing"
                className="inline-flex items-center gap-2 rounded-full border border-neutral-700 bg-neutral-900 px-6 py-3.5 text-base font-semibold text-neutral-200 transition-colors hover:border-neutral-500 hover:text-white"
              >
                View Pricing
              </Link>
            </div>
            <p className="mt-3 text-xs text-neutral-500">
              10 free MP4 exports/month · No watermark · No credit card required
            </p>
          </div>
        </section>

        {/* Real NexusCut Product Screenshot */}
        <section className="pb-16 px-6">
          <figure className="max-w-4xl mx-auto">
            <div className="overflow-hidden rounded-2xl border border-indigo-500/30 bg-neutral-900 shadow-2xl shadow-indigo-950/40">
              <Image
                src={screenshot}
                alt={data.screenshotAlt}
                className="w-full h-auto block"
                priority
              />
            </div>
            <figcaption className="mt-3 text-center text-sm text-neutral-400">
              {data.screenshotCaption}
            </figcaption>
          </figure>
        </section>

        {/* Competitor-Specific Step-by-Step Workflow */}
        <section className="pb-16 px-6">
          <div className="max-w-3xl mx-auto">
            <h2 className="text-2xl font-black text-white">{data.workflowHeading}</h2>
            <p className="mt-3 text-neutral-400 leading-relaxed">{data.workflowIntro}</p>
            <ol className="mt-6 grid gap-4">
              {data.workflowSteps.map((item, idx) => (
                <li
                  key={item.step}
                  className="rounded-2xl border border-neutral-800 bg-neutral-900/50 p-5 flex gap-4"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-indigo-500/20 border border-indigo-500/40 text-sm font-black text-indigo-300">
                    {idx + 1}
                  </span>
                  <div>
                    <h3 className="font-bold text-white">{item.step}</h3>
                    <p className="mt-1 text-sm text-neutral-400 leading-relaxed">{item.detail}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="pb-16 px-6">
          <div className="max-w-3xl mx-auto rounded-2xl border border-indigo-500/20 bg-indigo-950/20 p-6 md:p-8">
            <h2 className="text-xl font-black text-white flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-indigo-400 shrink-0" />
              {data.whyCreatorsSwitchTitle}
            </h2>
            <ul className="mt-4 space-y-3 text-neutral-300 leading-relaxed">
              {data.whyCreatorsSwitch.map((point) => (
                <li key={point} className="flex gap-3">
                  <CheckCircle2 className="mt-1 h-4 w-4 flex-none text-emerald-400" />
                  <span>{point}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="pb-20 px-6">
          <div className="max-w-3xl mx-auto">
            <h2 className="text-2xl font-black mb-3">{data.checklistHeading}</h2>
            <p className="text-sm text-neutral-400 mb-6">
              Checked directly against the live NexusCut build — we avoid publishing unverified
              third-party claims about {data.competitor}&apos;s changing plans.
            </p>
            <div className="overflow-hidden rounded-2xl border border-neutral-800">
              <div className="grid grid-cols-[1fr_auto] border-b border-neutral-800 bg-neutral-950/60">
                <div className="p-5 font-semibold text-neutral-400">Capability</div>
                <div className="p-5 text-center font-bold text-indigo-400">NexusCut</div>
              </div>
              {data.capabilities.map((row) => (
                <div
                  key={row.feature}
                  className="grid grid-cols-[1fr_auto] border-b border-neutral-800/50 transition-colors last:border-b-0 hover:bg-neutral-800/20"
                >
                  <div className="p-5 font-medium text-neutral-300">{row.feature}</div>
                  <div className="flex w-28 items-center justify-center border-l border-neutral-800">
                    {row.nexusCut ? (
                      <CheckCircle2 className="h-5 w-5 text-emerald-400" aria-label="Available" />
                    ) : (
                      <MinusCircle className="h-5 w-5 text-neutral-600" aria-label="Not available" />
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="pb-20 px-6">
          <div className="max-w-3xl mx-auto">
            <h2 className="text-2xl font-black mb-6">{data.limitationsHeading}</h2>
            <ul className="space-y-3">
              {data.limitations.map((item) => (
                <li key={item} className="flex gap-3 text-neutral-400 leading-relaxed">
                  <span className="mt-2 h-1.5 w-1.5 flex-none rounded-full bg-amber-400" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="pb-20 px-6">
          <div className="max-w-3xl mx-auto">
            <h2 className="text-2xl font-black mb-6">{data.questionsHeading}</h2>
            <ol className="space-y-4 text-neutral-400 leading-relaxed">
              {data.questions.map((item) => (
                <li key={item.title}>
                  <span className="font-bold text-white">{item.title}</span> {item.body}
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="pb-20 px-6">
          <div className="max-w-3xl mx-auto">
            <h2 className="text-2xl font-black mb-6">Frequently asked questions</h2>
            <dl className="divide-y divide-neutral-800 rounded-2xl border border-neutral-800">
              {data.faqs.map(({ q, a }) => (
                <div key={q} className="p-6">
                  <dt className="font-bold text-white">{q}</dt>
                  <dd className="mt-2 text-neutral-400 leading-relaxed">{a}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section className="pb-20 px-6">
          <div className="max-w-3xl mx-auto rounded-2xl border border-neutral-800 bg-neutral-900/40 p-6">
            <h2 className="text-lg font-bold text-white mb-4">More NexusCut comparisons</h2>
            <div className="flex flex-wrap gap-3">
              {otherComparisons.map((item) => (
                <Link
                  key={item.slug}
                  href={`/compare/${item.slug}`}
                  className="rounded-full border border-neutral-700 bg-neutral-950 px-4 py-2 text-sm font-semibold text-neutral-300 transition-colors hover:border-indigo-500 hover:text-white"
                >
                  {item.competitor} Alternative
                </Link>
              ))}
              <Link
                href="/compare/nexuscut-vs-nexusclips"
                className="rounded-full border border-neutral-700 bg-neutral-950 px-4 py-2 text-sm font-semibold text-neutral-300 transition-colors hover:border-indigo-500 hover:text-white"
              >
                NexusCut vs NexusClips
              </Link>
            </div>
          </div>
        </section>

        <section className="pb-28 px-6 text-center">
          <Link
            href="/editor"
            className="inline-flex items-center gap-2 rounded-full bg-indigo-600 px-8 py-4 text-lg font-bold text-white shadow-[0_0_40px_-10px_rgba(79,70,229,0.5)] transition-all hover:bg-indigo-500"
          >
            Open the Browser Editor <ArrowRight className="h-5 w-5" />
          </Link>
          <p className="mt-4 text-sm text-neutral-500">
            Free tier, no card, no watermark. Export your first clip in minutes.
          </p>
        </section>
      </main>

      <Footer />

      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJsonLd) }}
      />
    </div>
  );
}
