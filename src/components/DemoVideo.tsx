'use client';

import { useState } from 'react';
import { Video } from 'lucide-react';

/**
 * The homepage product showcase.
 *
 * The video is served from our own /public as a 720x1280 H.264 file with no
 * audio track (515 KB), transcoded from marketing/videos. The clip is vertical
 * because the product is, so the frame is 9:16 rather than 16:9 — a contained
 * 9:16 stream inside a 16:9 box is a narrow strip with black bars either side.
 *
 * The overlaid prompt hides once playback starts: it sits above the video, so
 * leaving it in place dimmed the demo behind a scrim and left a fake play
 * button on top of a playing clip.
 */
export default function DemoVideo() {
  const [playing, setPlaying] = useState(false);

  return (
    <div className="group relative mx-auto w-full max-w-sm overflow-hidden rounded-xl border border-white/10 bg-black shadow-2xl aspect-[9/16]">
      <video
        className="h-full w-full object-cover"
        controls
        playsInline
        preload="metadata"
        poster="/demo-poster.jpg"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
      >
        <source src="/demo.mp4" type="video/mp4" />
        Your browser does not support the video tag.
      </video>

      {!playing && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-black/40 p-6 text-center backdrop-blur-[2px]">
          <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-indigo-600/90 text-white shadow-lg transition-transform group-hover:scale-105">
            <Video className="h-7 w-7" />
          </div>
          <div className="mb-1 text-lg font-bold text-white">Word-By-Word AI Caption Demo</div>
          <div className="max-w-md text-sm text-gray-300">
            Drop any MP4 or MOV into the NexusCut Editor to preview real-time animated captions,
            timing cuts, and clean exports without watermarks.
          </div>
        </div>
      )}
    </div>
  );
}
