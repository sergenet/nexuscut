import { NextResponse } from 'next/server';

const LLMS_TXT = `# NexusCut

> NexusCut is a fast browser-based and mobile (iOS & Android) AI video editor built for short-form creators making TikTok, Instagram Reels, and YouTube Shorts.

## What NexusCut Does
- **Real Multi-Track Timeline in the Browser & Mobile:** Trim, split, reorder clips, record voiceovers, and layer Headline, Subtitle, and Body text overlays without installing heavy desktop software.
- **Word-by-Word Whisper AI Auto Captions (English, Japanese, Chinese, Korean & More):** Automatically transcribes speech with word-level timing, native CJK no-space grouping, Japanese punctuation restoration (。！？、), and burned-in Noto Sans CJK export so Japanese/Chinese/Korean subtitles never render as missing-glyph boxes.
- **Smart Cut & Nexus ScriptCut:** Automatically detects and cuts dead-air silence, filler words (including English "um/uh/like" and Japanese "えーと/あのー/まあ"), and repeated takes via reversible text-based editing.
- **Instant Server-Side MP4 Export:** Export crisp 9:16 vertical, 16:9 horizontal, or 1:1 square H.264 MP4 videos with chunked upload reliability for large 4K phone videos.
- **Free Tier & Cross-Platform Account:** Includes 10 free exports per month (720p / Fast 540p) with optional Creator, Pro, and Agency plans shared across Web, iOS, and Android.

## Key Pages
- [Homepage](https://nexuscut.io/)
- [Online Video Editor](https://nexuscut.io/editor)
- [Pricing & Plans](https://nexuscut.io/pricing)
- [NexusCut Mobile (iOS & Android)](https://nexuscut.io/products/mobile)
- [Editor Tutorial](https://nexuscut.io/tutorial)
- [Creator Blog & Guides](https://nexuscut.io/blog)
- [Creator Academy](https://nexuscut.io/academy)

## Free Tools
- [Auto Caption Generator](https://nexuscut.io/tools/auto-captions)
- [Japanese & CJK Auto Captions Generator](https://nexuscut.io/tools/japanese-auto-captions)
- [Remove Filler Words & Silence from Video](https://nexuscut.io/tools/remove-filler-words)
- [YouTube Shorts Maker](https://nexuscut.io/tools/youtube-shorts-maker)
- [TikTok Caption Generator](https://nexuscut.io/tools/tiktok-caption-generator)
- [Viral Hook Generator](https://nexuscut.io/tools/viral-hook-generator)
- [AI Background Removal](https://nexuscut.io/tools/remove-background)
- [AI Voiceover Studio (TTS)](https://nexuscut.io/tools/audio-studio)
- [Subtitle Style Generator](https://nexuscut.io/tools/subtitle-style-generator)

## Comparisons
- [CapCut Web Alternative](https://nexuscut.io/compare/capcut-alternative)
- [VEED.IO Alternative](https://nexuscut.io/compare/veed-alternative)
- [Kapwing Alternative](https://nexuscut.io/compare/kapwing-alternative)
- [Descript Alternative](https://nexuscut.io/compare/descript-alternative)

## Platform & Contact
- Website: https://nexuscut.io
- Sitemap: https://nexuscut.io/sitemap.xml
- Support: support@nexuscut.io
- Affiliate Program (30% recurring): https://nexuscut.io/affiliates
`;

export function GET() {
  return new NextResponse(LLMS_TXT, {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=3600, s-maxage=86400',
    },
  });
}
