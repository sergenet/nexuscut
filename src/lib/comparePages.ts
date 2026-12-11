export interface CompareCapability {
  feature: string;
  nexusCut: boolean;
}

export interface CompareFaq {
  q: string;
  a: string;
}

export interface CompareQuestion {
  title: string;
  body: string;
}

export interface CompareWorkflowStep {
  step: string;
  detail: string;
}

export interface ComparePageData {
  slug: string;
  competitor: string;
  metaTitle: string;
  metaDescription: string;
  badge: string;
  h1: string;
  intro: string;
  screenshotKey: 'editor' | 'captions' | 'scriptcut';
  screenshotAlt: string;
  screenshotCaption: string;
  workflowHeading: string;
  workflowIntro: string;
  workflowSteps: CompareWorkflowStep[];
  checklistHeading: string;
  limitationsHeading: string;
  questionsHeading: string;
  whyCreatorsSwitchTitle: string;
  whyCreatorsSwitch: string[];
  capabilities: CompareCapability[];
  limitations: string[];
  questions: CompareQuestion[];
  faqs: CompareFaq[];
}

export const COMPARE_PAGES: ComparePageData[] = [
  {
    slug: 'capcut-alternative',
    competitor: 'CapCut',
    metaTitle: 'CapCut Web Alternative Without Watermark | NexusCut',
    metaDescription:
      'Looking for a CapCut web alternative with no watermark on free exports? Compare what NexusCut ships in the browser today: multitrack timeline, AI auto-captions, voiceovers, and 10 free watermark-free MP4 exports/month.',
    badge: 'CapCut Alternative',
    h1: 'A Browser-Based CapCut Alternative Without Free-Tier Watermarks',
    intro:
      'Short-form creators hunting for a CapCut web alternative usually hit the same wall: they want a genuine multitrack browser timeline, quick word-level auto-captions, and clean MP4 downloads without a forced watermark or mandatory desktop install. Here is the exact workflow NexusCut delivers in Chrome, Edge, and Safari today.',
    screenshotKey: 'editor',
    screenshotAlt: 'NexusCut browser multitrack video editor with 9:16 framing, yellow Retention Focus captions, and video filmstrip timeline',
    screenshotCaption: 'Inside NexusCut’s live browser workspace: 9:16 vertical framing, Retention Focus captions, multitrack timeline, and one-click cloud MP4 export.',
    workflowHeading: 'How to cut and export a watermark-free 9:16 Short in 3 minutes',
    workflowIntro:
      'Instead of waiting on a multi-gigabyte desktop installer or discovering a watermark after rendering, a complete vertical edit in NexusCut takes four browser steps:',
    workflowSteps: [
      {
        step: 'Drop raw footage straight onto the browser timeline',
        detail: 'Open nexuscut.io/editor, pick 9:16 in the top bar, and choose Fill screen (crop edges) or Fit whole video without re-encoding locally.',
      },
      {
        step: 'Trim, split, and layer narration on dedicated tracks',
        detail: 'Use magnetic snapping to cut dead air, split clips at the playhead, or record a microphone voiceover directly onto the Audio Track with sample-accurate scrubbing.',
      },
      {
        step: 'Generate editable word-synced subtitles',
        detail: 'Run AI Magic → Auto Captions on either Original video or Voiceover, then tweak typos, font size, or vertical placement right on the canvas.',
      },
      {
        step: 'Download a clean cloud-rendered MP4',
        detail: 'Choose Fast (540p) for rapid drafts or High quality (720p free / 1080p paid). Your first 10 monthly free exports carry zero NexusCut watermark.',
      },
    ],
    checklistHeading: 'Verified NexusCut capabilities for CapCut web switchers',
    limitationsHeading: 'When a native desktop or mobile app like CapCut still wins',
    questionsHeading: 'Four export checks before switching your vertical editor',
    whyCreatorsSwitchTitle: 'Why short-form creators test NexusCut as a CapCut web alternative',
    whyCreatorsSwitch: [
      '10 free MP4 exports per month with zero watermark (540p Fast or up to 720p High quality) — test a real upload on TikTok, Reels, or Shorts before paying anything.',
      'True multitrack browser timeline: layer video, recorded voiceovers, audio FX, styled captions, and transitions without installing software on a work laptop or Chromebook.',
      'Word-synced AI Auto-Captions for either original video speech or recorded voiceovers, with editable caption styling and word-level timing.',
      'Cloud-rendered MP4 exports so lightweight laptops stay quiet instead of maxing out local CPU/GPU during render.',
      'Flat solo pricing when you scale up: Creator is $12/month for unlimited 1080p exports; Pro ($29/month, 7-day trial) adds Nexus ScriptCut, Growth Mode hooks, and Brand Kits.',
    ],
    capabilities: [
      { feature: 'Free tier with zero watermark (10 exports/month up to 720p)', nexusCut: true },
      { feature: 'Browser-based multitrack timeline (video, voiceover, audio FX, captions)', nexusCut: true },
      { feature: 'Word-synced AI auto-captions from original video or voiceover', nexusCut: true },
      { feature: 'Built-in webcam, screen, and microphone voiceover recording', nexusCut: true },
      { feature: '9:16 vertical, 16:9 horizontal, and 1:1 square Fill/Fit framing', nexusCut: true },
      { feature: 'Transcript-based video editing (Nexus ScriptCut on Pro)', nexusCut: true },
      { feature: 'Server-rendered MP4 downloads (no heavy desktop install)', nexusCut: true },
      { feature: 'Offline desktop or full native mobile editing suite', nexusCut: false },
      { feature: 'Heavy 3D keyframe VFX / multi-cam 4K studio grading', nexusCut: false },
    ],
    limitations: [
      'NexusCut is engineered for fast browser editing of short-form vertical clips (TikTok, Reels, YouTube Shorts), not 4K multi-camera cinema grading.',
      'Exports run through a cloud rendering queue rather than instant local GPU export, and uploads are scoped for creator clips rather than raw 10 GB camera cards.',
      'One seat per account — Agency adds five switchable client Brand Kits, not collaborative team seats.',
      'If you depend on trending native phone templates or editing offline on an airplane, a native mobile app will fit better.',
    ],
    questions: [
      {
        title: 'Does the free plan actually export without a watermark?',
        body: 'Always export a test clip before investing an hour in an edit. NexusCut free exports (up to 10/month at 540p Fast or 720p High quality) carry no watermark.',
      },
      {
        title: 'Can you record a voiceover and caption that exact voiceover?',
        body: 'Many short-form creators cut B-roll first and narrate over it. NexusCut lets you record voiceovers directly onto the audio track and run Auto-Captions specifically on the voiceover track.',
      },
      {
        title: 'Are your captions editable after transcription?',
        body: 'Whisper transcription is fast, not psychic. Make sure your editor lets you fix proper nouns, adjust timing on the timeline, and restyle captions without starting over.',
      },
      {
        title: 'How much does unlimited 1080p cost once you publish regularly?',
        body: 'Check the entry paid tier rather than just the free teaser. NexusCut Creator unlocks unlimited 1080p MP4 exports at $12/month with no annual lock-in.',
      },
    ],
    faqs: [
      {
        q: 'Is NexusCut free to use as a CapCut web alternative?',
        a: 'Yes. The free tier gives you access to the browser multitrack editor, standard AI auto-captions, and 10 watermark-free MP4 exports every month (540p Fast or up to 720p High quality) with no credit card required.',
      },
      {
        q: 'Does NexusCut add a watermark to free exports?',
        a: 'No. Free exports on NexusCut do not include a NexusCut watermark. You only see a logo watermark if you intentionally upload and enable your own Brand Kit logo on Pro or Agency.',
      },
      {
        q: 'Do I have to download or install software to use NexusCut?',
        a: 'No. The multitrack timeline, webcam/voiceover recorder, auto-captions, and cloud MP4 exports all run directly inside your web browser.',
      },
      {
        q: 'What happens if I need unlimited 1080p exports?',
        a: 'The Creator plan is $12/month for unlimited 1080p exports. Pro ($29/month with a 7-day free trial) adds Growth Mode, Nexus ScriptCut transcript editing, filler-word suggestions, priority export queue, and Brand Kits.',
      },
    ],
  },
  {
    slug: 'veed-alternative',
    competitor: 'VEED.IO',
    metaTitle: 'VEED.IO Alternative With No Watermark on Free Exports | NexusCut',
    metaDescription:
      'Searching for a VEED.IO alternative without watermarks on free exports? See what NexusCut offers in the browser: word-synced AI auto-captions, voiceover recording, transcript editing, and 10 free watermark-free MP4 exports/month.',
    badge: 'VEED.IO Alternative',
    h1: 'A Browser VEED.IO Alternative With Zero Watermark on Free Exports',
    intro:
      'Creators searching for a VEED.IO alternative usually want automated subtitles and quick talking-head cuts in the browser without discovering a corner watermark or a steep monthly tier when they click Export. Below is how NexusCut handles AI captioning, voiceover timing, and clean MP4 rendering.',
    screenshotKey: 'captions',
    screenshotAlt: 'NexusCut AI Magic panel showing Smart Cut, Original video vs Voiceover caption source toggle, and timed yellow captions track',
    screenshotCaption: 'NexusCut’s AI Magic workspace: switch Caption Source between Original video and Voiceover, remove dead air with Smart Cut, and edit individual subtitle blocks on the Captions track.',
    workflowHeading: 'How to auto-caption a clip or voiceover with zero watermark',
    workflowIntro:
      'If your #1 job is turning talking-head footage or narrated B-roll into crisp captioned clips for Reels, Shorts, and LinkedIn, here is the NexusCut subtitle pipeline:',
    workflowSteps: [
      {
        step: 'Pick your audio source: Original video or Voiceover',
        detail: 'In AI Magic, toggle Original video for talking-head footage or Voiceover when narrating over B-roll — NexusCut automatically selects Voiceover right after you record narration.',
      },
      {
        step: 'Generate word-aligned phrases straight onto the Captions track',
        detail: 'Whisper transcribes clean audio without silence-padding drift and maps every phrase directly to its exact trimmed clip offset on the timeline.',
      },
      {
        step: 'Fix spelling or restyle captions in bulk',
        detail: 'Click any subtitle block on the canvas or open Bulk Edit Captions to fix brand names, adjust font size, or apply Brand Kit colors across the whole video.',
      },
      {
        step: 'Export a clean MP4 with burned-in subtitles',
        detail: 'Download up to 10 watermark-free MP4s every month on the Free tier, or upgrade to Creator ($12/mo) for unlimited 1080p renders.',
      },
    ],
    checklistHeading: 'Subtitle and browser-editing features shipped in NexusCut',
    limitationsHeading: 'Where VEED.IO or enterprise video suites may fit better',
    questionsHeading: 'Three subtitle reliability checks before committing to an online editor',
    whyCreatorsSwitchTitle: 'Why creators compare NexusCut against browser subtitle tools',
    whyCreatorsSwitch: [
      'Export up to 10 captioned clips every month on the Free plan with zero watermark — test real viewer retention before ever pulling out a credit card.',
      'Full multitrack timeline underneath your subtitles so you can trim awkward pauses, add music/SFX, and split clips without breaking caption sync.',
      'Dedicated Voiceover caption mode that converts browser recordings into PCM WAV for instant scrubbing and accurate timestamp alignment.',
      'Optional Nexus ScriptCut (Pro) to delete spoken mistakes, filler words, and repeated phrases directly from the transcript with full undo support.',
      'Transparent solo-creator pricing: $12/month (Creator) for unlimited 1080p MP4 exports or $29/month (Pro) for Growth Mode, ScriptCut, and Brand Kits.',
    ],
    capabilities: [
      { feature: 'Free exports without a watermark (10/month up to 720p)', nexusCut: true },
      { feature: 'AI Auto-Captions with customizable font, color, and position', nexusCut: true },
      { feature: 'Retention Focus word-highlighting captions (Pro Growth Mode)', nexusCut: true },
      { feature: 'Multitrack timeline for video, voiceover, audio FX, and text', nexusCut: true },
      { feature: 'Transcript-based video cutting (Nexus ScriptCut on Pro)', nexusCut: true },
      { feature: 'Built-in browser voiceover, webcam, and screen recording', nexusCut: true },
      { feature: 'Brand Kit with custom fonts, colors, and optional logo watermark', nexusCut: true },
      { feature: 'Multi-user team review links and shared workspaces', nexusCut: false },
      { feature: 'AI avatar presenters or synthetic lip-sync dubbing', nexusCut: false },
    ],
    limitations: [
      'No AI avatar presenters, synthetic lip-sync dubbing, or multi-seat client review links — NexusCut is built for hands-on creators and solo studios.',
      'Final MP4 exports run on server queues (Fast 540p or High quality 720p/1080p) rather than local GPU acceleration.',
      'Optimized for vertical and short-form publishing; multi-hour webinars or broadcast documentaries are better edited in desktop NLEs.',
    ],
    questions: [
      {
        title: 'Can you export a clean, unwatermarked clip on the free tier?',
        body: 'Test the export path on day one. On NexusCut, your first 10 monthly exports at 540p or 720p download as clean MP4 files with no watermark.',
      },
      {
        title: 'Do captions stay synced when you trim or move a voiceover?',
        body: 'NexusCut maps Whisper word timestamps directly to each clip’s exact timeline offset so voiceover edits and trims stay aligned.',
      },
      {
        title: 'Can you save your project locally and pick up later?',
        body: 'NexusCut lets you save local project files (including recorded voiceovers) and also supports cloud project syncing.',
      },
    ],
    faqs: [
      {
        q: 'Does NexusCut put a watermark on free videos like some online editors?',
        a: 'No. NexusCut’s Free plan includes 10 MP4 exports per month (540p Fast or up to 720p High quality) with zero NexusCut watermark.',
      },
      {
        q: 'Can NexusCut auto-caption TikToks, Reels, and YouTube Shorts?',
        a: 'Yes. Upload a clip or record directly in the browser, pick Original video or Voiceover as your caption source, and generate editable timed captions straight onto your text track.',
      },
      {
        q: 'How much does NexusCut cost if I upgrade from Free?',
        a: 'Creator is $12/month for unlimited 1080p exports. Pro is $29/month (with a 7-day free trial) and adds Growth Mode, Nexus ScriptCut transcript editing, Brand Kit, and priority rendering. Agency is $49/month with five client Brand Kits.',
      },
      {
        q: 'Can I cancel my paid plan anytime?',
        a: 'Yes. There are no long-term contracts, and you can manage or cancel billing anytime inside My Account.',
      },
    ],
  },
  {
    slug: 'kapwing-alternative',
    competitor: 'Kapwing',
    metaTitle: 'Kapwing Alternative Without Watermark for Shorts & Reels | NexusCut',
    metaDescription:
      'Looking for a Kapwing alternative without a watermark on free exports? Explore NexusCut: a fast browser multitrack video editor with AI auto-captions, vertical 9:16 framing, voiceover recording, and 10 free watermark-free exports/month.',
    badge: 'Kapwing Alternative',
    h1: 'A Fast Kapwing Alternative Without Watermarks on Free Exports',
    intro:
      'Solo creators looking for a Kapwing alternative usually want to reframe 16:9 clips to 9:16 vertical, drop in bold captions, and export clean MP4s without paying per-seat team pricing or hitting a watermark on free drafts. Here is how NexusCut handles rapid vertical repurposing in one browser tab.',
    screenshotKey: 'editor',
    screenshotAlt: 'NexusCut top canvas bar showing instant 9:16 aspect ratio switcher, Fill/Fit framing controls, Brand Kit, and Export Video',
    screenshotCaption: 'Permanent framing controls in NexusCut: switch between 9:16, 16:9, and 1:1 and toggle Fill screen vs. Fit whole video without hunting through submenus.',
    workflowHeading: 'How to repurpose a horizontal clip into a 9:16 Reel or Short',
    workflowIntro:
      'Repurposing YouTube clips, podcasts, or screen recordings into vertical social posts shouldn’t require building nested sequences. Here is the single-operator workflow in NexusCut:',
    workflowSteps: [
      {
        step: 'Switch canvas aspect ratio in one click',
        detail: 'Pick 9:16 Vertical (or 1:1 Square) right in the top bar and toggle Fill screen (crop edges cleanly) vs. Fit whole video (preserve full wide frame).',
      },
      {
        step: 'Cut dead air automatically with Smart Cut',
        detail: 'Run AI Magic → Smart Cut to strip silent gaps while protecting word endings so your clip opens fast and holds viewer retention.',
      },
      {
        step: 'Layer captions, headlines, and B-Roll suggestions',
        detail: 'Add top hook headlines, generate word-synced Auto Captions, or pull suggested portrait stock clips from Pexels directly onto your timeline.',
      },
      {
        step: 'Export a portable MP4 without watermarks',
        detail: 'Publish up to 10 watermark-free clips per month free, or use Agency ($49/mo) if you manage up to five distinct client Brand Kits solo.',
      },
    ],
    checklistHeading: 'Solo vertical-repurposing tools built into NexusCut',
    limitationsHeading: 'When a collaborative team studio like Kapwing makes more sense',
    questionsHeading: 'Three framing and pricing checks for solo social editors',
    whyCreatorsSwitchTitle: 'Built for solo short-form creators, not per-seat team overhead',
    whyCreatorsSwitch: [
      '10 free watermark-free MP4 exports every month so you can actually publish real Shorts, Reels, and TikToks from the free tier.',
      'One-click aspect ratio switching (9:16 vertical, 16:9 horizontal, 1:1 square) plus Fill screen vs. Fit whole video framing controls pinned to the top toolbar.',
      'Full multitrack browser timeline with magnetic snapping, clip splitting, trimming, voiceover recording, and AI auto-captions.',
      'Cloud-rendered MP4 exports with both Fast (540p) draft mode and High quality (720p free / 1080p paid) publishing mode.',
      'Flat solo pricing starting at $12/month for unlimited 1080p exports — plus an Agency tier ($49/month) with five switchable client Brand Kits for one-person studios.',
    ],
    capabilities: [
      { feature: 'Free MP4 exports without any watermark (10 exports/month)', nexusCut: true },
      { feature: 'Instant 9:16, 16:9, and 1:1 canvas with Fill / Fit framing', nexusCut: true },
      { feature: 'Browser multitrack timeline with split, trim, and audio tracks', nexusCut: true },
      { feature: 'Word-synced AI auto-captions from video or voiceover', nexusCut: true },
      { feature: 'Smart Cut silence removal & Nexus ScriptCut transcript editing', nexusCut: true },
      { feature: 'Pexels stock B-Roll suggestions and built-in TTS audio studio', nexusCut: true },
      { feature: 'Real-time multi-user multiplayer editing workspaces', nexusCut: false },
      { feature: 'Built-in social media auto-scheduler', nexusCut: false },
    ],
    limitations: [
      'No real-time multiplayer editing or shared team logins — every NexusCut account is designed for a single operator.',
      'No built-in social auto-scheduler; NexusCut downloads a standard MP4 file you own and upload anywhere.',
      'Aimed at practical talking-head, tutorial, and short-form social cuts rather than complex keyframed motion-graphics animations.',
    ],
    questions: [
      {
        title: 'Are you paying for team collaboration features you never use?',
        body: 'Many cloud video studios price around per-seat collaboration. If you edit solo (or run a one-person client shop), a focused single-operator tool saves significantly every month.',
      },
      {
        title: 'How fast can you reframe a horizontal clip into 9:16 vertical?',
        body: 'In NexusCut, aspect ratio (9:16 / 16:9 / 1:1) and framing (Fill screen vs. Fit whole video) sit permanently in the top editor bar so you can switch formats instantly.',
      },
      {
        title: 'Do you get a real MP4 file you own?',
        body: 'Every NexusCut export renders to a portable MP4 file with burned-in captions and mixed audio ready for YouTube Shorts, TikTok, or Instagram Reels.',
      },
    ],
    faqs: [
      {
        q: 'Is NexusCut a free Kapwing alternative without a watermark?',
        a: 'Yes. NexusCut includes 10 exports per month on its free plan (540p Fast or up to 720p High quality) with no watermark.',
      },
      {
        q: 'Can I edit 9:16 vertical videos for TikTok and Reels in NexusCut?',
        a: 'Yes. NexusCut supports 9:16 vertical, 16:9 widescreen, and 1:1 square canvases with instant Fill screen and Fit whole video framing options.',
      },
      {
        q: 'Does NexusCut require a fast computer?',
        a: 'No. Final MP4 rendering happens on NexusCut’s cloud servers rather than your local CPU, so even lightweight laptops can export cleanly.',
      },
      {
        q: 'What if I manage videos for multiple clients?',
        a: 'The Agency plan ($49/month with a 7-day trial) gives one operator five switchable client Brand Kits (colors, custom fonts, and optional client logo watermarks) plus top export queue priority.',
      },
    ],
  },
  {
    slug: 'descript-alternative',
    competitor: 'Descript',
    metaTitle: 'Descript Alternative in the Browser (Nexus ScriptCut) | NexusCut',
    metaDescription:
      'Want a browser-based Descript alternative for cutting video from a transcript without installing a heavy desktop app? Explore Nexus ScriptCut inside NexusCut: reversible transcript cuts, filler-word suggestions, multitrack timeline, and auto-captions.',
    badge: 'Descript Alternative',
    h1: 'A Lightweight Browser Descript Alternative: Edit Video Like a Document',
    intro:
      'Deleting spoken mistakes by clicking words in a transcript is the fastest way to tighten talking-head Shorts and tutorials — and you shouldn’t have to install a heavyweight desktop suite just to cut a 60-second clip. With Nexus ScriptCut inside NexusCut, transcript cutting runs directly in your browser alongside a full multitrack timeline.',
    screenshotKey: 'scriptcut',
    screenshotAlt: 'Nexus ScriptCut modal showing clickable spoken transcript words, highlighted cut selections, Select suggestions button, and Apply reversible cuts button',
    screenshotCaption: 'Nexus ScriptCut in action: click individual spoken words or review violet filler/repetition suggestions, then apply reversible cuts directly to your video timeline.',
    workflowHeading: 'How transcript-based cutting works in Nexus ScriptCut',
    workflowIntro:
      'Every cut in Nexus ScriptCut is human-reviewed and 100% reversible so automated rules never chop the start of a real word:',
    workflowSteps: [
      {
        step: 'Transcribe your talking-head clip in the browser',
        detail: 'Drop your video onto the timeline (or record directly with NexusCut’s webcam recorder) and run Auto Captions to generate word-level timing.',
      },
      {
        step: 'Click mistakes, fillers, or repeated takes in ScriptCut',
        detail: 'Open AI Magic → Nexus ScriptCut. Click any spoken word to strike it out, or click Select suggestions to highlight detected filler words and repeated phrases in violet.',
      },
      {
        step: 'Apply reversible cuts straight to the multitrack timeline',
        detail: 'Click Apply reversible cuts. NexusCut slices and tightens the underlying video track automatically — and pressing Undo restores the entire original timeline and transcript.',
      },
      {
        step: 'Polish with Retention Focus captions and cloud MP4 export',
        detail: 'Fine-tune any splice on the timeline, style your captions with Growth Mode or Brand Kit, and render a clean 1080p MP4 in the cloud.',
      },
    ],
    checklistHeading: 'Transcript-editing & short-form features inside NexusCut',
    limitationsHeading: 'When a dedicated podcast studio like Descript is the better tool',
    questionsHeading: 'Three questions to test on any transcript-based video editor',
    whyCreatorsSwitchTitle: 'Why short-form creators use Nexus ScriptCut in the browser',
    whyCreatorsSwitch: [
      'Runs 100% in your browser — open nexuscut.io/editor, transcribe your clip, and start cutting without downloading multi-gigabyte desktop software.',
      'Reversible transcript cuts: select any spoken word, filler word, or repeated phrase in Nexus ScriptCut, preview the exact time saved, and undo anytime.',
      'Optional filler-word and repetition suggestions — nothing is deleted automatically behind your back; you approve every single cut.',
      'Seamless handoff to a real multitrack timeline: after tightening speech in ScriptCut, layer voiceovers, transitions, Retention Focus captions, and Brand Kits in the same tab.',
      'Test the browser editor and auto-captions free first (10 watermark-free exports/month), then start a 7-day free Pro trial ($29/mo after) whenever you want ScriptCut.',
    ],
    capabilities: [
      { feature: 'Edit video by deleting transcript words (Nexus ScriptCut on Pro)', nexusCut: true },
      { feature: 'Optional filler-word and repeated-phrase cut suggestions (Pro)', nexusCut: true },
      { feature: 'Full undo support restoring timeline and transcript cleanly', nexusCut: true },
      { feature: 'Smart Cut silence and dead-air tightening', nexusCut: true },
      { feature: 'Word-synced AI auto-captions & Retention Focus highlighting', nexusCut: true },
      { feature: '100% browser-based editor with cloud MP4 exports', nexusCut: true },
      { feature: 'Voice cloning / AI overdub speech synthesis of your own voice', nexusCut: false },
      { feature: 'Multi-track 4-host podcast audio mastering studio', nexusCut: false },
    ],
    limitations: [
      'NexusCut does not clone your voice or generate AI overdubs to replace misspoken words — ScriptCut removes mistakes cleanly rather than synthesizing fake audio.',
      'Built primarily for solo creators cutting short-form talking-head videos, Reels, TikToks, and Shorts rather than multi-hour, multi-speaker studio podcasts.',
      'Nexus ScriptCut and Growth Mode are Pro features ($29/month, includes a 7-day free trial); the free plan includes the multitrack editor, standard Auto-Captions, and 10 watermark-free exports/month.',
    ],
    questions: [
      {
        title: 'Does transcript editing lock you out of fine timeline trims?',
        body: 'In NexusCut, ScriptCut writes reversible cuts directly onto your multitrack timeline, so you can still drag clip edges, split frames, or layer B-roll manually afterward.',
      },
      {
        title: 'Are filler words removed automatically or with your approval?',
        body: 'Automatic cuts often clip the start of real words. Nexus ScriptCut highlights suggested fillers and repetitions in violet so you inspect and apply cuts with one click — and undo anytime.',
      },
      {
        title: 'Can you test the browser editor before starting a Pro trial?',
        body: 'Yes. Open the editor on the free tier first, record or drop in a clip, test auto-captions and cloud MP4 exports with no watermark, then start the 7-day Pro trial when you want ScriptCut.',
      },
    ],
    faqs: [
      {
        q: 'Can I edit video by editing text in my browser with NexusCut?',
        a: 'Yes. Nexus ScriptCut (included in NexusCut Pro, with a 7-day free trial) transcribes your clip and lets you click spoken words, filler words, or repeated phrases to cut the matching video sections reversibly.',
      },
      {
        q: 'Does NexusCut offer AI voice cloning / overdub?',
        a: 'No. NexusCut focuses on fast, clean cuts and captions (plus standard text-to-speech voices in Audio Studio), rather than cloning a speaker’s personal voice.',
      },
      {
        q: 'What is included in the free plan vs. Pro?',
        a: 'The free plan includes the browser multitrack editor, standard Auto-Captions, and 10 watermark-free MP4 exports/month up to 720p. Pro ($29/month after a 7-day free trial) adds unlimited 1080p exports, Nexus ScriptCut, Growth Mode, filler-word suggestions, priority rendering, and Brand Kits.',
      },
      {
        q: 'Can I undo a ScriptCut edit if a cut feels too tight?',
        a: 'Yes. ScriptCut cuts are completely reversible — clicking Undo restores both the timeline segments and the full transcript immediately.',
      },
    ],
  },
];

export function getComparePageBySlug(slug: string): ComparePageData | undefined {
  return COMPARE_PAGES.find((page) => page.slug === slug);
}
