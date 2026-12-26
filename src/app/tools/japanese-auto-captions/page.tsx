import type { Metadata } from 'next';
import React from 'react';
import Link from 'next/link';
import Navigation from '@/components/Navigation';
import Footer from '@/components/Footer';
import { ArrowRight, Captions, CheckCircle2, Globe2, Smartphone, Sparkles } from 'lucide-react';

export const metadata: Metadata = {
  title: 'Japanese Auto Captions & Subtitles Generator (日本語自動字幕) | NexusCut',
  description:
    'Generate accurate Japanese, Chinese, and Korean auto captions in your browser or on iOS/Android. No awkward spaces, natural 。！？、 line breaks, and crisp Noto Sans CJK burned-in MP4 export.',
  alternates: { canonical: 'https://nexuscut.io/tools/japanese-auto-captions' },
  openGraph: {
    title: 'Japanese Auto Captions & Subtitles Generator | NexusCut',
    description:
      'Auto-generate Japanese captions without broken spaces or missing-character boxes. Export crisp 9:16 Reels, TikToks & YouTube Shorts in minutes.',
    url: 'https://nexuscut.io/tools/japanese-auto-captions',
    type: 'website',
  },
};

const features = [
  {
    icon: Captions,
    title: 'No awkward spaces between Japanese words',
    text: 'Most English-first editors insert ugly spaces between every Whisper token. NexusCut detects Japanese and Chinese text automatically, joins tokens naturally, and breaks lines cleanly on 、。！？.',
  },
  {
    icon: Sparkles,
    title: 'Crisp Noto Sans CJK export — zero □□□ boxes',
    text: 'Server-side FFmpeg exports automatically switch to Noto Sans CJK JP (plus SC and KR for Chinese & Korean), so burned-in subtitles and titles always render sharply in your final MP4.',
  },
  {
    icon: Smartphone,
    title: 'Built for 9:16 Shorts, Reels & TikTok',
    text: 'Automatic line wrapping sized for vertical 9:16 mobile screens, plus a real multi-track timeline to tweak timing, font size, colors, and headlines on desktop, iPhone, or Android.',
  },
  {
    icon: Globe2,
    title: 'Works for mixed Japanese + English clips',
    text: 'Keep brand names, English words, and Japanese sentences seamlessly formatted on the same line, and export files with your Japanese project name preserved.',
  },
];

const faqs = [
  {
    q: 'Why do other auto-caption tools add spaces or boxes (□□□) in Japanese videos?',
    a: 'Most web editors join speech-recognition tokens with spaces and burn subtitles using Latin-only fonts like Roboto or Montserrat. NexusCut detects Japanese/CJK text automatically, joins phrases without unwanted spaces, breaks on Japanese punctuation, and renders exports with Noto Sans CJK JP.',
  },
  {
    q: 'Does NexusCut work on iPhone and Android for Japanese captions?',
    a: 'Yes. You can use NexusCut directly in mobile Safari/Chrome at nexuscut.io/editor or install the native NexusCut iOS and Android apps with the same Japanese auto-caption and Noto Sans CJK export pipeline.',
  },
  {
    q: 'Can I edit the Japanese subtitles before exporting?',
    a: 'Yes. Every generated caption sits on a real timeline where you can fix kanji/kana wording, adjust timing, change colors or vertical position, and add custom Headline or Subtitle layers.',
  },
  {
    q: 'Is it free to try?',
    a: 'Yes. NexusCut includes 10 free exports per month so you can upload a Japanese clip, generate auto-captions, edit on the timeline, and download your finished MP4 before deciding on a paid plan.',
  },
];

const jsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'SoftwareApplication',
      name: 'NexusCut Japanese Auto Captions Generator',
      applicationCategory: 'MultimediaApplication',
      operatingSystem: 'Web, iOS, Android',
      url: 'https://nexuscut.io/tools/japanese-auto-captions',
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
      inLanguage: ['en', 'ja', 'zh', 'ko'],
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

export default function JapaneseAutoCaptionsPage() {
  return (
    <div className="min-h-screen bg-gray-950 text-white flex flex-col font-sans">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <Navigation />
      <main className="flex-grow pt-32 pb-20 px-4 md:px-8 max-w-5xl mx-auto w-full">
        <section className="text-center max-w-3xl mx-auto">
          <span className="inline-flex items-center rounded-full border border-indigo-400/30 bg-indigo-500/10 px-3 py-1 text-xs font-bold uppercase tracking-wide text-indigo-300">
            Japanese &amp; CJK Auto Captions · 日本語自動字幕
          </span>
          <h1 className="mt-5 text-4xl md:text-6xl font-extrabold tracking-tight">
            Japanese Auto Captions <span className="text-transparent bg-clip-text bg-gradient-to-r from-indigo-400 to-purple-400">Without Broken Spaces or Boxes</span>
          </h1>
          <p className="mt-6 text-xl text-gray-300 leading-relaxed">
            Auto-transcribe Japanese videos with Whisper AI, get clean punctuation-aware lines (。！？、), fine-tune on a real timeline, and export sharp burned-in MP4s rendered with Noto Sans CJK JP.
          </p>
          <p className="mt-3 text-base text-gray-400 leading-relaxed">
            日本語音声から自動でテロップ・字幕を生成。不自然なスペースや文字化け（□□□）なしで、縦型ショート動画（TikTok・Reels・YouTube Shorts）をブラウザやスマホからすぐ書き出せます。
          </p>
          <div className="mt-9 flex flex-col sm:flex-row justify-center gap-3">
            <Link
              href="/editor?format=shorts"
              className="inline-flex items-center justify-center gap-2 rounded-full bg-indigo-600 px-7 py-4 text-lg font-bold text-white transition-colors hover:bg-indigo-500 shadow-lg shadow-indigo-600/25"
            >
              Generate Japanese Captions Free <ArrowRight className="w-5 h-5" />
            </Link>
            <Link
              href="/tools/auto-captions"
              className="inline-flex items-center justify-center rounded-full border border-neutral-700 px-7 py-4 text-lg font-bold text-neutral-200 transition-colors hover:bg-white/5"
            >
              Try Standalone SRT Generator
            </Link>
          </div>
        </section>

        <section className="mt-20 grid gap-5 md:grid-cols-2">
          {features.map(({ icon: Icon, title, text }) => (
            <article key={title} className="rounded-2xl border border-gray-800 bg-gray-900/90 p-6 flex gap-4">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400">
                <Icon className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-white">{title}</h2>
                <p className="mt-2 text-sm leading-6 text-gray-400">{text}</p>
              </div>
            </article>
          ))}
        </section>

        <section className="mt-14 rounded-2xl border border-emerald-500/20 bg-emerald-500/5 p-6 md:p-8">
          <h2 className="text-2xl font-bold text-white">日本語クリエイター向けポイント</h2>
          <ul className="mt-4 space-y-2.5 text-sm md:text-base text-gray-300">
            <li className="flex items-start gap-2.5">
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              <span>音声から日本語を自動認識し、句読点（、。！？）に合わせて1行約16文字で見やすく自動分割</span>
            </li>
            <li className="flex items-start gap-2.5">
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              <span>「えーと」「あのー」「まあ」などの日本語フィラー検出（ScriptCut）にも対応</span>
            </li>
            <li className="flex items-start gap-2.5">
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              <span>書き出し時は Noto Sans CJK JP を自動適用し、日本語プロジェクト名のままMP4保存可能</span>
            </li>
          </ul>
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
