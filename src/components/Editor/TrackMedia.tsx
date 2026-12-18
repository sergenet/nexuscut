import React, { useEffect, useRef, useState } from 'react';
import { TrackSegment, useEditorStore } from '@/store/useEditorStore';
import { getPlaybackAudioContext, loadDecodedAudioBuffer } from '@/lib/webAudioPlayer';

interface TrackVideoProps {
  activeVideo: TrackSegment;
  currentTime: number;
  isPlaying: boolean;
  isMuted: boolean;
  frameMode: 'fit' | 'fill';
  onDurationResolved?: (duration: number) => void;
  onForceReload?: () => void;
}

export const TrackVideo = React.memo(React.forwardRef<HTMLVideoElement, TrackVideoProps>(({ activeVideo, currentTime, isPlaying, isMuted, frameMode, onDurationResolved, onForceReload }, ref) => {
  const localRef = useRef<HTMLVideoElement>(null);
  const onDurationResolvedRef = useRef(onDurationResolved);
  const onForceReloadRef = useRef(onForceReload);
  const lastResolvedRef = useRef<string | null>(null);
  const recoveredSrcRef = useRef<string | null>(null);
  const seekWatchdogRef = useRef<number | null>(null);

  useEffect(() => {
    onDurationResolvedRef.current = onDurationResolved;
  }, [onDurationResolved]);

  useEffect(() => {
    onForceReloadRef.current = onForceReload;
  }, [onForceReload]);
  
  useEffect(() => {
    return () => {
      if (seekWatchdogRef.current !== null) {
        window.clearTimeout(seekWatchdogRef.current);
        seekWatchdogRef.current = null;
      }
      if (localRef.current) {
        localRef.current.pause();
      }
    };
  }, []);

  // Self-heal if iOS Safari evicts a blob: URL from memory: recreate a typed
  // ObjectURL from the in-memory File in mediaLibrary so the canvas never stays blank.
  const handleVideoError = React.useCallback(() => {
    const failedSrc = activeVideo.src;
    if (!failedSrc || recoveredSrcRef.current === failedSrc) return;
    recoveredSrcRef.current = failedSrc;
    const state = useEditorStore.getState();
    const match = state.mediaLibrary.find(
      (item) => item.file && (item.url === failedSrc || (activeVideo.name && item.name === activeVideo.name))
    );
    if (!match?.file) return;
    const rawFile = match.file;
    const typedFile = !rawFile.type ? new File([rawFile], rawFile.name || 'video.mp4', { type: 'video/mp4' }) : rawFile;
    const freshUrl = URL.createObjectURL(typedFile);
    state.setMediaLibrary(
      state.mediaLibrary.map((item) => (item.id === match.id ? { ...item, file: typedFile, url: freshUrl } : item))
    );
    state.tracks.forEach((t) => {
      state.updateAllSegments(t.id, { src: freshUrl }, (s) => s.src === failedSrc);
    });
  }, [activeVideo.name, activeVideo.src]);

  const handleRef = React.useCallback((el: HTMLVideoElement | null) => {
    localRef.current = el;
    if (typeof ref === 'function') ref(el);
    else if (ref) ref.current = el;
  }, [ref]);

  const reportDuration = React.useCallback(() => {
    const media = localRef.current;
    const duration = media?.duration;
    if (!duration || !Number.isFinite(duration) || duration <= 0 || !onDurationResolvedRef.current) return;

    const key = `${activeVideo.id}:${activeVideo.src}:${duration}`;
    if (lastResolvedRef.current === key) return;
    lastResolvedRef.current = key;
    onDurationResolvedRef.current(duration);
  }, [activeVideo.id, activeVideo.src]);

  const expectedOffset = Math.max(0, currentTime - (activeVideo.start || 0) + (activeVideo.sourceStart || 0));
  const expectedOffsetRef = useRef(expectedOffset);
  expectedOffsetRef.current = expectedOffset;
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const lastReloadResetAtRef = useRef(0);
  const expectedVol = isMuted ? 0 : Math.min(1, Math.max(0, activeVideo.volume ?? 1));
  // On iOS Safari HTMLMediaElement.volume is read-only; only .muted actually mutes playback.
  const effectiveMuted = isMuted || expectedVol === 0;

  const armSeekWatchdog = React.useCallback((el: HTMLVideoElement, target: number) => {
    if (seekWatchdogRef.current !== null) {
      window.clearTimeout(seekWatchdogRef.current);
      seekWatchdogRef.current = null;
    }
    seekWatchdogRef.current = window.setTimeout(() => {
      seekWatchdogRef.current = null;
      if (localRef.current !== el) return;
      const latestTarget = expectedOffsetRef.current;
      // Only recover if the seek target hasn't moved on AND the video is still stuck far away
      if (Math.abs(latestTarget - target) > 0.35 && !isPlayingRef.current) return;
      const drift = Math.abs(el.currentTime - latestTarget);
      if (drift <= 0.25 && !el.seeking) return;

      const now = Date.now();
      if (now - lastReloadResetAtRef.current < 800) return;
      lastReloadResetAtRef.current = now;

      // iOS Chrome/Safari (WKWebView) can silently drop or stall currentTime seeks
      // on blob: URLs even when seekable reports [0..duration]. Force a clean reset.
      if (isPlayingRef.current) {
        try {
          el.load();
          el.play().catch(() => {});
        } catch {}
      } else if (onForceReloadRef.current) {
        onForceReloadRef.current();
      } else {
        try { el.load(); } catch {}
      }
    }, 220);
  }, []);

  const seekVideoElement = React.useCallback((el: HTMLVideoElement, target: number) => {
    const canSeekTarget = (() => {
      try {
        if (!Number.isFinite(el.duration) || el.seekable.length === 0) return false;
        for (let i = 0; i < el.seekable.length; i++) {
          if (target >= el.seekable.start(i) - 0.05 && target <= el.seekable.end(i) + 0.05) {
            return true;
          }
        }
        return false;
      } catch {
        return false;
      }
    })();

    // Chrome/Edge MediaRecorder WebM blobs often lack EBML Cues/Duration headers,
    // causing el.currentTime = 0 to be ignored while stuck at the paused frame.
    if (target <= 0.05 && el.currentTime > 0.2 && !canSeekTarget) {
      const now = Date.now();
      if (now - lastReloadResetAtRef.current > 400) {
        lastReloadResetAtRef.current = now;
        try {
          el.load();
          return;
        } catch {}
      }
    }

    // On iOS WebKit, seeking paused video to 0.001 instead of exact 0 prevents
    // AVPlayer from stalling on frame 0 or leaving the prior paused frame painted.
    const seekTarget = !isPlayingRef.current && target === 0 && Number.isFinite(el.duration) && el.duration > 0.01
      ? 0.001
      : target;

    try {
      el.currentTime = seekTarget;
    } catch {}

    armSeekWatchdog(el, target);
  }, [armSeekWatchdog]);

  // Sync position immediately when video metadata is loaded
  const syncPositionOnReady = React.useCallback(() => {
    reportDuration();
    const el = localRef.current;
    if (!el) return;
    const target = expectedOffsetRef.current;
    if (el.paused) {
      // On iOS Safari, nudging currentTime to 0.001 when parked at 0 forces
      // the hardware decoder to paint the first frame instead of a black box.
      const targetOffset = target === 0 && Number.isFinite(el.duration) && el.duration > 0.01 ? 0.001 : target;
      if (Math.abs(el.currentTime - targetOffset) > 0.04 || (target === 0 && el.currentTime === 0 && Number.isFinite(el.duration))) {
        try {
          el.currentTime = targetOffset;
        } catch {}
      }
    }
    if (isPlaying && el.paused) {
      el.play().catch(e => console.log('Video play after metadata prevented', e));
    }
  }, [isPlaying, reportDuration]);

  // Main video playback and seek synchronizer
  useEffect(() => {
    const el = localRef.current;
    if (!el) return;

    el.muted = effectiveMuted;
    if (el.volume !== expectedVol) {
      try {
        el.volume = expectedVol;
      } catch {}
    }

    if (isPlaying) {
      if (el.paused) {
        if (Math.abs(el.currentTime - expectedOffset) > 0.03) {
          seekVideoElement(el, expectedOffset);
        }
        el.play().catch(e => console.log('Video play prevented', e));
      } else {
        // While actively playing, resync on discontinuous jump
        const drift = Math.abs(el.currentTime - expectedOffset);
        if (drift > 0.45) {
          seekVideoElement(el, expectedOffset);
        }
      }
    } else {
      if (!el.paused) {
        el.pause();
      }
      // Strict sample-accurate seek when paused or scrubbing
      const drift = Math.abs(el.currentTime - expectedOffset);
      if (drift > 0.02) {
        seekVideoElement(el, expectedOffset);
      }
    }
  }, [expectedOffset, expectedVol, effectiveMuted, isPlaying, isMuted, seekVideoElement]);

  const visualEffectFilter: Record<string, string> = {
    mono: 'grayscale(1)',
    warm: 'sepia(0.28) saturate(1.18) brightness(1.04)',
    cool: 'saturate(1.08) hue-rotate(8deg) brightness(1.03)',
    contrast: 'contrast(1.2) saturate(1.12)',
  };

  return (
    <video 
      ref={handleRef}
      src={activeVideo.src}
      className={`w-full h-full ${frameMode === 'fill' ? 'object-cover' : 'object-contain'} transition-transform`}
      style={{
         transform: `scale(${activeVideo.scale ?? 1}) translate3d(${(activeVideo.x || 50) - 50}%, ${(activeVideo.y || 50) - 50}%, 0)`,
         WebkitTransform: `scale(${activeVideo.scale ?? 1}) translate3d(${(activeVideo.x || 50) - 50}%, ${(activeVideo.y || 50) - 50}%, 0)`,
         opacity: activeVideo.opacity ?? 1,
         filter: visualEffectFilter[activeVideo.visualEffect || ''] || undefined,
      }}
      muted={effectiveMuted}
      playsInline
      preload="auto"
      onLoadedMetadata={syncPositionOnReady}
      onLoadedData={syncPositionOnReady}
      onDurationChange={reportDuration}
      onCanPlay={syncPositionOnReady}
      onError={handleVideoError}
      onSeeked={() => {
        const el = localRef.current;
        if (!el) return;
        const target = expectedOffsetRef.current;
        if (Math.abs(el.currentTime - target) <= 0.15 && seekWatchdogRef.current !== null) {
          window.clearTimeout(seekWatchdogRef.current);
          seekWatchdogRef.current = null;
        }
        if (!isPlaying && Math.abs(el.currentTime - target) > 0.06) {
          seekVideoElement(el, target);
          return;
        }
        if (isPlaying && el.paused) {
          el.play().catch(() => {});
        }
      }}
    />
  );
}));

TrackVideo.displayName = 'TrackVideo';

interface TrackAudioProps {
  audioSeg: TrackSegment;
  currentTime: number;
  isPlaying: boolean;
  isMuted: boolean;
  onRef?: (el: HTMLAudioElement | null) => void;
}

export const TrackAudio: React.FC<TrackAudioProps> = React.memo(({ audioSeg, currentTime, isPlaying, isMuted, onRef }) => {
  const localRef = useRef<HTMLAudioElement>(null);
  const sourceNodeRef = useRef<AudioBufferSourceNode | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const startedCtxTimeRef = useRef(0);
  const startedOffsetRef = useRef(0);

  const [decodedBuffer, setDecodedBuffer] = useState<AudioBuffer | null>(null);
  const [webAudioFailed, setWebAudioFailed] = useState(false);

  const stopWebAudio = React.useCallback(() => {
    const srcNode = sourceNodeRef.current;
    sourceNodeRef.current = null;
    if (srcNode) {
      srcNode.onended = null;
      try { srcNode.stop(); } catch {}
      try { srcNode.disconnect(); } catch {}
    }
    const gainNode = gainNodeRef.current;
    gainNodeRef.current = null;
    if (gainNode) {
      try { gainNode.disconnect(); } catch {}
    }
  }, []);

  // Pre-decode audio into Web Audio API so iOS Safari can play audio tracks
  // concurrently with an unmuted <video> without pausing either element.
  useEffect(() => {
    let cancelled = false;
    stopWebAudio();
    if (!audioSeg.src) return;

    loadDecodedAudioBuffer(audioSeg.src).then((buf) => {
      if (cancelled) return;
      if (buf) {
        setDecodedBuffer(buf);
        setWebAudioFailed(false);
      } else {
        setDecodedBuffer(null);
        setWebAudioFailed(true);
      }
    });

    return () => {
      cancelled = true;
      stopWebAudio();
    };
  }, [audioSeg.src, stopWebAudio]);

  useEffect(() => {
    return () => {
      stopWebAudio();
      if (localRef.current) {
        localRef.current.pause();
        localRef.current.removeAttribute('src');
        localRef.current.load();
      }
    };
  }, [stopWebAudio]);

  const handleRef = React.useCallback((el: HTMLAudioElement | null) => {
    localRef.current = el;
    onRef?.(el);
  }, [onRef]);

  const isActive = currentTime >= audioSeg.start && currentTime < audioSeg.end;
  const expectedTime = Math.max(0, currentTime - audioSeg.start + (audioSeg.sourceStart || 0));
  const rawVol = isMuted ? 0 : Math.min(2, Math.max(0, audioSeg.volume ?? 1));
  const expectedVol = Math.min(1, rawVol);
  const effectiveMuted = isMuted || rawVol === 0;

  // Web Audio playback synchronizer (primary path — iOS Safari & Android safe)
  useEffect(() => {
    if (!decodedBuffer) {
      stopWebAudio();
      return;
    }

    if (gainNodeRef.current) {
      gainNodeRef.current.gain.value = effectiveMuted ? 0 : rawVol;
    }

    if (isActive && isPlaying && !effectiveMuted) {
      const ctx = getPlaybackAudioContext();
      if (!ctx) return;
      if (ctx.state !== 'running') {
        ctx.resume().catch(() => {});
      }

      if (sourceNodeRef.current) {
        const estimatedPos = startedOffsetRef.current + Math.max(0, ctx.currentTime - startedCtxTimeRef.current);
        if (Math.abs(estimatedPos - expectedTime) <= 0.45) {
          return;
        }
        stopWebAudio();
      }

      const remainingInBuffer = decodedBuffer.duration - expectedTime;
      const remainingInSegment = audioSeg.end - currentTime;
      const playDuration = Math.min(remainingInBuffer, remainingInSegment);
      if (playDuration <= 0.01) return;

      try {
        const source = ctx.createBufferSource();
        source.buffer = decodedBuffer;
        const gain = ctx.createGain();
        gain.gain.value = rawVol;
        source.connect(gain);
        gain.connect(ctx.destination);
        source.onended = () => {
          if (sourceNodeRef.current === source) {
            sourceNodeRef.current = null;
            gainNodeRef.current = null;
          }
        };
        startedCtxTimeRef.current = ctx.currentTime;
        startedOffsetRef.current = expectedTime;
        sourceNodeRef.current = source;
        gainNodeRef.current = gain;
        source.start(0, expectedTime, playDuration);
      } catch (err) {
        console.warn('Web Audio start failed, falling back to <audio>:', err);
        stopWebAudio();
        setWebAudioFailed(true);
      }
    } else {
      stopWebAudio();
    }
  }, [decodedBuffer, isActive, isPlaying, effectiveMuted, rawVol, expectedTime, audioSeg.end, currentTime, stopWebAudio]);

  // Fallback <audio> sync (only used if Web Audio decoding failed, e.g. cross-origin URL)
  const syncPositionOnReady = React.useCallback(() => {
    const el = localRef.current;
    if (!el || !webAudioFailed) return;
    if (el.paused) {
      const target = isActive ? expectedTime : (audioSeg.sourceStart || 0);
      if (Math.abs(el.currentTime - target) > 0.04) {
        try {
          el.currentTime = target;
        } catch {}
      }
      if (isActive && isPlaying) {
        el.play().catch(e => console.warn('Audio play after metadata failed:', e));
      }
    }
  }, [isActive, expectedTime, isPlaying, audioSeg.sourceStart, webAudioFailed]);

  useEffect(() => {
    if (!webAudioFailed) return;
    const el = localRef.current;
    if (!el) return;

    el.muted = effectiveMuted;
    if (el.volume !== expectedVol) {
      try {
        el.volume = expectedVol;
      } catch {}
    }

    if (isActive) {
      if (isPlaying) {
        if (el.paused) {
          if (Math.abs(el.currentTime - expectedTime) > 0.02) {
            try {
              el.currentTime = expectedTime;
            } catch {}
          }
          el.play().catch(e => console.warn('Audio play failed:', e));
        } else {
          const drift = Math.abs(el.currentTime - expectedTime);
          if (drift > 0.45) {
            try {
              el.currentTime = expectedTime;
            } catch {}
          }
        }
      } else {
        if (!el.paused) {
          el.pause();
        }
        const drift = Math.abs(el.currentTime - expectedTime);
        if (drift > 0.02) {
          try {
            el.currentTime = expectedTime;
          } catch {}
        }
      }
    } else {
      if (!el.paused) {
        el.pause();
      }
      if (currentTime <= audioSeg.start) {
        const primeTime = audioSeg.sourceStart || 0;
        if (Math.abs(el.currentTime - primeTime) > 0.02) {
          try {
            el.currentTime = primeTime;
          } catch {}
        }
      }
    }
  }, [webAudioFailed, isActive, expectedTime, expectedVol, effectiveMuted, isPlaying, currentTime, audioSeg.start, audioSeg.sourceStart]);

  if (!webAudioFailed) {
    return null;
  }

  return (
    <audio 
      ref={handleRef}
      src={audioSeg.src} 
      muted={effectiveMuted}
      preload="auto"
      className="hidden"
      onLoadedMetadata={syncPositionOnReady}
      onCanPlay={syncPositionOnReady}
      onSeeked={() => {
        const el = localRef.current;
        if (el && isActive && isPlaying && el.paused) {
          el.play().catch(() => {});
        }
      }}
      onEnded={() => {
        const el = localRef.current;
        if (el) {
          el.currentTime = expectedTime;
        }
      }}
    />
  );
});

TrackAudio.displayName = 'TrackAudio';
