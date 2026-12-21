/* eslint-disable react-hooks/exhaustive-deps -- playback effects intentionally react to timeline identity changes without restarting on every clock tick. */
"use client";

import React, { useEffect, useRef, useState } from 'react';
import { useEditorStore } from '@/store/useEditorStore';
import { Play, Pause, SkipBack, SkipForward, Volume2, VolumeX, Maximize2, Minimize2, Trash2 } from 'lucide-react';
import { TrackVideo, TrackAudio } from './TrackMedia';
import { suspendWebAudioPlayback, unlockWebAudioPlayback } from '@/lib/webAudioPlayer';

export default function Canvas() {
  const { isPlaying, setIsPlaying, isRecordingVoiceover, currentTime, setCurrentTime, videoDuration, setVideoDuration, tracks, aspectRatio, frameMode, updateSegment, brandKit, brandLogoEnabled, brandLogoPosition, brandLogoSize, brandLogoOpacity, selectedSegmentId, selectSegment, removeSegment } = useEditorStore();
  const requestRef = useRef<number>(0);
  const lastTimeRef = useRef<number>(0);
  const videoRef = useRef<HTMLVideoElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const [isMuted, setIsMuted] = useState(false);
  // Mute preview audio while recording a voiceover so speaker output never
  // bleeds into the mic or triggers iOS AVAudioSession contention/AEC chopping.
  const effectiveMuted = isMuted || isRecordingVoiceover;

  useEffect(() => {
    if (isRecordingVoiceover) {
      suspendWebAudioPlayback();
    }
  }, [isRecordingVoiceover]);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [previewScale, setPreviewScale] = useState(1);
  const [videoResetNonce, setVideoResetNonce] = useState(0);
  const isIOSWebKit = typeof navigator !== 'undefined' && (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );

  // VideoEditor keeps desktop and mobile layouts mounted and hides one with
  // CSS. Only the visible canvas may drive the shared Zustand playback clock
  // or audio elements; otherwise both canvases advance the timeline at once.
  const isVisibleCanvas = () => containerRef.current?.offsetParent !== null;

  useEffect(() => {
    const handleFullscreenChange = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  // Text sizes are authored against a 600px-high design canvas. Scale them
  // for the actual preview so a smaller editor panel matches the export's
  // relative layout instead of clipping large captions.
  useEffect(() => {
    const element = previewRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const updateScale = () => {
      if (element.clientHeight > 0) setPreviewScale(Math.max(0.35, Math.min(1.5, element.clientHeight / 600)));
    };
    updateScale();
    const observer = new ResizeObserver(updateScale);
    observer.observe(element);
    return () => observer.disconnect();
  }, [aspectRatio]);

  useEffect(() => {
    if (!brandKit?.fontUrl) return;
    const style = document.createElement('style');
    style.dataset.nexusBrandFont = 'true';
    style.textContent = `@font-face{font-family:"Nexus Brand";src:url("${brandKit.fontUrl.replace(/["\\]/g, '')}");font-display:swap;}`;
    document.head.appendChild(style);
    return () => style.remove();
  }, [brandKit?.fontUrl]);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      containerRef.current?.requestFullscreen().catch(err => console.error(err));
    } else {
      document.exitFullscreen();
    }
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
        const state = useEditorStore.getState();
        if (state.selectedSegmentId) {
          const track = state.tracks.find(t => t.segments.some(s => s.id === state.selectedSegmentId));
          if (track && !track.isLocked) {
            state.removeSegment(track.id, state.selectedSegmentId);
            state.selectSegment(null);
          }
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Filter out hidden tracks for rendering
  const visibleTracks = tracks.filter(t => !t.isHidden);

  // Find active video (include exact end boundary while paused so scrubbing
  // or stopping at the end of a clip keeps the last frame instead of blanking)
  const videoTrack = visibleTracks.find(t => t.type === 'video');
  const activeVideo =
    videoTrack?.segments.find(s => currentTime >= s.start && currentTime < s.end) ||
    (!isPlaying ? videoTrack?.segments.find(s => currentTime >= s.start && currentTime <= s.end) : undefined);

  function handleDurationResolved(actualSourceDuration: number) {
    if (!activeVideo || !Number.isFinite(actualSourceDuration) || actualSourceDuration <= 0) return;

    const sourceStart = activeVideo.sourceStart ?? 0;
    const availableDuration = Math.max(0, actualSourceDuration - sourceStart);
    const knownSourceDuration = activeVideo.sourceDuration;
    const expectedUntrimmedDuration = Math.max(0, (knownSourceDuration ?? activeVideo.duration) - sourceStart);
    const isUntouchedImport = Math.abs(activeVideo.duration - expectedUntrimmedDuration) < 0.25;

    if (!isUntouchedImport || availableDuration <= activeVideo.duration + 0.1) return;

    updateSegment(activeVideo.trackId, activeVideo.id, {
      duration: availableDuration,
      end: activeVideo.start + availableDuration,
      sourceDuration: actualSourceDuration,
    });
  }

  // Find active text segments across all text tracks
  const activeTexts = visibleTracks
    .filter(t => t.type === 'text')
    .flatMap(t => t.segments)
    .filter(s => currentTime >= s.start && currentTime < s.end);

  // Gather all audio segments from all tracks to preload them
  const allAudioSegments = React.useMemo(() => {
    return tracks.filter(t => !t.isHidden).flatMap(t => t.segments.filter(s => s.type === 'audio'));
  }, [tracks]);

  // Calculate player transition overlay
  let transitionOpacity = 0;
  let transitionColor = '#000'; // dip to black
  visibleTracks.forEach(t => {
    t.segments.forEach(seg => {
      if (seg.transitionOut) {
        const type = seg.transitionOut.type;
        const duration = seg.transitionOut.duration;
        const peakTime = seg.end;
        const distFromPeak = Math.abs(currentTime - peakTime);
        const halfT = duration / 2;
        
        if (distFromPeak < halfT) {
          transitionOpacity = 1 - (distFromPeak / halfT);
          if (type !== 'Dip to Black') {
            transitionColor = '#fff'; // wipe or crossfade fallback
          }
        }
      }
    });
  });

  // Keep track of audio element references for global controls (e.g. pause when hidden)
  const audioRefs = useRef<{ [key: string]: HTMLAudioElement | null }>({});
  useEffect(() => {
    if (!isVisibleCanvas()) {
      allAudioSegments.forEach(audio => audioRefs.current[audio.id]?.pause());
    }
  }, [isPlaying, allAudioSegments]);

  const seekMediaToTimeline = React.useCallback((targetTime: number) => {
    setCurrentTime(targetTime);
    const state = useEditorStore.getState();
    const vTrack = state.tracks.filter(t => !t.isHidden).find(t => t.type === 'video');
    if (videoRef.current) {
      const vid = videoRef.current;
      const targetVideo = vTrack?.segments.find(s => targetTime >= s.start && targetTime < s.end)
        || vTrack?.segments.find(s => targetTime >= s.start && targetTime <= s.end);
      const offset = targetVideo
        ? Math.max(0, targetTime - (targetVideo.start || 0) + (targetVideo.sourceStart || 0))
        : 0;
      const needsHardReset = Math.abs(vid.currentTime - offset) > 0.15 && (
        isIOSWebKit || (offset <= 0.05 && (!Number.isFinite(vid.duration) || vid.seekable.length === 0))
      );
      if (needsHardReset) {
        // iOS Chrome/Safari (WKWebView/AVPlayer) frequently ignores currentTime seeks
        // on paused blob: videos. Remounting the <video> tears down the stuck AVPlayer
        // and guarantees playback and preview reset cleanly to the clip start.
        if (state.isPlaying) {
          if (offset <= 0.05) {
            try { vid.load(); } catch {}
          } else {
            try { vid.currentTime = offset; } catch {}
          }
          vid.play().catch(() => {});
        } else {
          setVideoResetNonce((n) => n + 1);
        }
      } else {
        const seekTarget = !state.isPlaying && offset === 0 && Number.isFinite(vid.duration) && vid.duration > 0.01
          ? 0.001
          : offset;
        try { vid.currentTime = seekTarget; } catch {}
      }
    }
    const audioSegs = state.tracks.filter(t => !t.isHidden).flatMap(t => t.segments.filter(s => s.type === 'audio'));
    audioSegs.forEach(seg => {
      const el = audioRefs.current[seg.id];
      if (el) {
        const target = targetTime >= seg.start && targetTime < seg.end
          ? targetTime - seg.start + (seg.sourceStart || 0)
          : (seg.sourceStart || 0);
        try { el.currentTime = Math.max(0, target); } catch {}
      }
    });
  }, [isIOSWebKit, setCurrentTime]);

  useEffect(() => {
    const handleReset = () => seekMediaToTimeline(0);
    window.addEventListener('timeline_reset_to_start', handleReset);
    return () => window.removeEventListener('timeline_reset_to_start', handleReset);
  }, [seekMediaToTimeline]);

  // Simulate playback loop driving the global time
  const animate = (time: number) => {
    if (!isVisibleCanvas()) return;

    if (lastTimeRef.current !== undefined) {
      const deltaTime = (time - lastTimeRef.current) / 1000;
      useEditorStore.setState((state) => {
        const newTime = state.currentTime + deltaTime;

        if (state.videoDuration > 0 && newTime >= state.videoDuration) {
          // Playback finished, return to start!
          return { currentTime: 0, isPlaying: false };
        }
        return { currentTime: newTime };
      });
    }
    lastTimeRef.current = time;
    requestRef.current = requestAnimationFrame(animate);
  };

  useEffect(() => {
    if (isPlaying && isVisibleCanvas()) {
      lastTimeRef.current = performance.now();
      requestRef.current = requestAnimationFrame(animate);
    }
    return () => {
      if (requestRef.current) {
        cancelAnimationFrame(requestRef.current);
      }
    };
  }, [isPlaying]);

  // Dynamically set video duration based on tracks
  useEffect(() => {
    let max = 0; 
    tracks.forEach(t => t.segments.forEach(s => {
      if (s.end > max) max = s.end;
    }));
    // We set a minimum 5s duration so the timeline isn't tiny
    setVideoDuration(Math.max(max, 5));
  }, [tracks, setVideoDuration]);

  const formatTime = (timeInSeconds: number) => {
    const mins = Math.floor(timeInSeconds / 60);
    const secs = Math.floor(timeInSeconds % 60);
    const frames = Math.floor((timeInSeconds % 1) * 30); // assuming 30fps
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}:${frames.toString().padStart(2, '0')}`;
  };

  return (
    <div className="flex flex-col h-full bg-neutral-950 border border-neutral-800 rounded-2xl overflow-hidden shadow-2xl" ref={containerRef}>
      {/* Canvas Area */}
      <div className="flex-1 bg-black flex items-center justify-center relative overflow-hidden group">
        
        {/* Actual Video Rendering */}
        <div 
          className="h-full w-auto max-w-full relative flex items-center justify-center overflow-hidden bg-black"
          ref={previewRef}
          style={{ aspectRatio: aspectRatio.replace(':', ' / ') }}
          onClick={() => {
            if (selectedSegmentId) selectSegment(null);
          }}
        >
          {activeVideo && activeVideo.src ? (
            activeVideo.type === 'image' ? (
              <img 
                key={activeVideo.id}
                src={activeVideo.src}
                alt="Media Canvas"
                className="w-full h-full object-contain transition-transform"
                style={{
                   transform: `scale(${activeVideo.scale ?? 1}) translate3d(${(activeVideo.x || 50) - 50}%, ${(activeVideo.y || 50) - 50}%, 0)`,
                   WebkitTransform: `scale(${activeVideo.scale ?? 1}) translate3d(${(activeVideo.x || 50) - 50}%, ${(activeVideo.y || 50) - 50}%, 0)`,
                   opacity: activeVideo.opacity ?? 1
                }}
              />
            ) : (
              <TrackVideo
                key={`${activeVideo.src}:${videoResetNonce}`}
                ref={videoRef}
                activeVideo={activeVideo}
                currentTime={currentTime}
                isPlaying={isPlaying}
                isMuted={effectiveMuted}
                frameMode={frameMode}
                onDurationResolved={handleDurationResolved}
                onForceReload={() => setVideoResetNonce((n) => n + 1)}
              />
            )
          ) : (
            <div className="text-neutral-600 font-mono text-xl opacity-50 select-none flex flex-col items-center gap-4">
              <div className="w-24 h-24 rounded-full bg-neutral-900 border border-neutral-800 flex items-center justify-center">
                NexusEngine
              </div>
              <p>No Media at {formatTime(currentTime)}</p>
            </div>
          )}

          {activeTexts.map(textSeg => {
            const isSelected = selectedSegmentId === textSeg.id;
            const hasVisibleText = Boolean(textSeg.text?.trim());
            if (!hasVisibleText && (!isSelected || isPlaying)) {
              return null;
            }
            const encodedRetentionMatch = textSeg.text?.match(/^(.*)\[\[([^\]]+)\]\](.*)$/);
            const retentionParts = textSeg.retentionWords?.length
              ? textSeg.retentionWords.map((word, index) => ({ word, active: index === textSeg.activeWordIndex }))
              : encodedRetentionMatch
                ? [
                    ...encodedRetentionMatch[1].trim().split(/\s+/).filter(Boolean).map(word => ({ word, active: false })),
                    { word: encodedRetentionMatch[2], active: true },
                    ...encodedRetentionMatch[3].trim().split(/\s+/).filter(Boolean).map(word => ({ word, active: false })),
                  ]
                : null;
            // Japanese/Chinese words carry no spaces between tokens; keep the
            // preview identical to the FFmpeg export's retentionJoin.
            const isCjkText = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff66-\uff9f]/.test(textSeg.retentionWords?.join('') || textSeg.text || '');
            const retentionJoiner = isCjkText ? '' : ' ';
            // Portrait CJK captions need more characters per line: Japanese
            // phrases are long and dense, and at the landscape/default size
            // they wrap into three cramped lines on a 9:16 canvas.
            const isPortraitJapaneseCaption = textSeg.name === 'Caption' && aspectRatio === '9:16' && isCjkText;
            const captionWidth = isPortraitJapaneseCaption ? '96%' : '90%';
            const captionFontScale = isPortraitJapaneseCaption ? 0.72 : 1;
            const shadow = textSeg.textShadow
              ? `${textSeg.shadowColor || 'rgba(0,0,0,0.8)'} 0px 2px ${textSeg.shadowBlur ?? 8}px`
              : 'none';
            const textStroke = textSeg.outlineWidth
              ? { WebkitTextStroke: `${textSeg.outlineWidth}px ${textSeg.outlineColor || '#000000'}` }
              : {};
            return (
              <div
                key={textSeg.id}
                onClick={(e) => {
                  if (!isPlaying) {
                    e.stopPropagation();
                    selectSegment(textSeg.id);
                  }
                }}
                className={`absolute whitespace-pre-wrap transition-shadow ${isPlaying ? 'pointer-events-none' : 'pointer-events-auto cursor-pointer select-none'} ${isSelected && !isPlaying ? 'ring-2 ring-indigo-500 ring-offset-2 ring-offset-black/50 rounded-md' : 'hover:ring-1 hover:ring-white/40'}`}
                style={{
                  left: `${textSeg.x ?? 50}%`,
                  top: `${textSeg.y ?? 50}%`,
                  transform: `translate(${textSeg.textAlign === 'left' ? '0%' : textSeg.textAlign === 'right' ? '-100%' : '-50%'}, -50%)`,
                  width: captionWidth,
                  fontFamily: textSeg.name === 'Caption' && brandKit?.fontUrl ? '"Nexus Brand", sans-serif' : textSeg.fontFamily ? `"${textSeg.fontFamily}", sans-serif` : '"Inter", sans-serif',
                  fontSize: `${Math.round((textSeg.fontSize || 64) * previewScale * captionFontScale)}px`,
                  color: textSeg.name === 'Caption' ? (brandKit?.primaryColor || textSeg.color || '#ffffff') : (textSeg.color || '#ffffff'),
                  fontWeight: textSeg.bold ? 'bold' : 'normal',
                  fontStyle: textSeg.italic ? 'italic' : 'normal',
                  textAlign: textSeg.textAlign || 'center',
                  letterSpacing: textSeg.letterSpacing ? `${textSeg.letterSpacing}px` : 'normal',
                  lineHeight: textSeg.lineHeight ?? 1.2,
                  textShadow: shadow,
                  ...textStroke,
                  zIndex: isSelected ? 40 : 20,
                  maxWidth: captionWidth,
                }}
              >
                {isSelected && !isPlaying && (
                  <div
                    className="absolute -top-9 left-1/2 -translate-x-1/2 flex items-center gap-1.5 bg-black/90 border border-neutral-700 shadow-xl rounded-full px-2.5 py-1 text-xs z-50 pointer-events-auto"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <span className="text-[10px] font-bold text-neutral-300 select-none">{textSeg.name || 'Text'}</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        const track = tracks.find(t => t.segments.some(s => s.id === textSeg.id));
                        removeSegment(track?.id || textSeg.trackId, textSeg.id);
                        selectSegment(null);
                      }}
                      className="p-1 rounded-full bg-rose-600 hover:bg-rose-500 text-white transition-colors"
                      title="Delete text on canvas"
                      aria-label="Delete text"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                )}
                <span className="inline-block">
                  {retentionParts?.length
                    ? retentionParts.map((part, index) => <React.Fragment key={`${textSeg.id}-${index}`}><span style={{ color: part.active ? (brandKit?.secondaryColor || '#FFD400') : (brandKit?.primaryColor || '#FFFFFF'), fontSize: part.active ? '1.12em' : '1em' }}>{part.word}</span>{index < retentionParts.length - 1 ? retentionJoiner : ''}</React.Fragment>)
                    : hasVisibleText
                      ? textSeg.text
                      : <span className="opacity-45 italic">{textSeg.name ? `Type your ${textSeg.name.toLowerCase()}...` : 'Type text...'}</span>}
                </span>
              </div>
            );
          })}
          {brandLogoEnabled && brandKit?.logoUrl && <img src={brandKit.logoUrl} alt="Brand watermark" className="pointer-events-none absolute z-30 object-contain" style={{ width: `${brandLogoSize}%`, maxHeight: `${brandLogoSize}%`, opacity: brandLogoOpacity / 100, top: brandLogoPosition.startsWith('top') ? '4%' : undefined, bottom: brandLogoPosition.startsWith('bottom') ? '4%' : undefined, left: brandLogoPosition.endsWith('left') ? '4%' : undefined, right: brandLogoPosition.endsWith('right') ? '4%' : undefined }} />}
          
          {/* Legacy Simulated Transition Overlay */}
          {transitionOpacity > 0 && (
            <div 
              className="absolute inset-0 pointer-events-none z-30"
              style={{
                backgroundColor: transitionColor,
                opacity: transitionOpacity
              }}
            />
          )}
        </div>

        {/* Audio Elements (Hidden but Preloaded) */}
        {allAudioSegments.map(audioSeg => (
          <TrackAudio 
            key={audioSeg.id}
            audioSeg={audioSeg}
            currentTime={currentTime}
            isPlaying={isPlaying}
            isMuted={effectiveMuted}
            onRef={(el) => { audioRefs.current[audioSeg.id] = el; }}
          />
        ))}

        {/* Timecode Overlay */}
        <div className="absolute top-4 right-4 bg-black/60 backdrop-blur-md px-3 py-1 rounded-md text-emerald-400 font-mono text-sm border border-neutral-800 z-40">
          {formatTime(currentTime)}
        </div>
      </div>

      {/* Playback Controls */}
      <div className="h-12 bg-neutral-900 border-t border-neutral-800 flex items-center px-2 sm:h-14 md:h-16 md:px-4 max-sm:landscape:h-10">
        
        <div className="flex-1 flex justify-start items-center gap-1 md:gap-4 text-neutral-400 font-mono text-[10px] md:text-sm max-sm:landscape:hidden">
          <span>{formatTime(currentTime)}</span>
          <span className="text-neutral-600">/</span>
          <span>{formatTime(videoDuration)}</span>
        </div>

        <div className="flex items-center justify-center gap-3 md:gap-6 max-sm:landscape:gap-0">
          <button 
            onClick={() => {
              // Dispatching timeline_reset_to_start triggers both Canvas's
              // seekMediaToTimeline(0) listener and Timeline's scroll-to-0 reset once.
              window.dispatchEvent(new Event('timeline_reset_to_start'));
            }}
            className="text-neutral-400 hover:text-white transition-colors max-sm:landscape:hidden"
            title="Send timeline to beginning"
          >
            <SkipBack className="h-4 w-4 sm:h-5 sm:w-5" />
          </button>
          
          <button 
            onClick={() => {
              const latest = useEditorStore.getState();
              if (!latest.isPlaying) {
                const rewinding = latest.videoDuration > 0 && latest.currentTime >= latest.videoDuration - 0.05;
                const startAt = rewinding ? 0 : latest.currentTime;
                if (rewinding) {
                  setCurrentTime(0);
                }
                // Trigger play() and unlock Web Audio synchronously inside the tap
                // gesture so iOS Safari plays both unmuted <video> and Web Audio
                // voiceover tracks simultaneously without pausing either.
                unlockWebAudioPlayback();
                const vid = videoRef.current;
                const latestVideoTrack = latest.tracks.filter(t => !t.isHidden).find(t => t.type === 'video');
                if (vid && vid.paused) {
                  const targetVideo = latestVideoTrack?.segments.find(s => startAt >= s.start && startAt < s.end);
                  if (targetVideo) {
                    const offset = Math.max(0, startAt - (targetVideo.start || 0) + (targetVideo.sourceStart || 0));
                    const needsHardResetToStart = offset <= 0.05 && vid.currentTime > 0.15 && (
                      isIOSWebKit || !Number.isFinite(vid.duration) || vid.seekable.length === 0
                    );
                    if (needsHardResetToStart) {
                      try { vid.load(); } catch {}
                    } else if (Math.abs(vid.currentTime - offset) > 0.04) {
                      try { vid.currentTime = offset === 0 ? 0.001 : offset; } catch {}
                    }
                    vid.play().catch(() => {});
                  }
                }
                const latestAudioSegments = latest.tracks.filter(t => !t.isHidden).flatMap(t => t.segments.filter(s => s.type === 'audio'));
                latestAudioSegments.forEach(seg => {
                  const el = audioRefs.current[seg.id];
                  if (el && el.paused && startAt >= seg.start && startAt < seg.end) {
                    const target = Math.max(0, startAt - seg.start + (seg.sourceStart || 0));
                    if (Math.abs(el.currentTime - target) > 0.04) {
                      try { el.currentTime = target; } catch {}
                    }
                    el.play().catch(() => {});
                  }
                });
                setIsPlaying(true);
              } else {
                setIsPlaying(false);
              }
            }}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-indigo-600 text-white shadow-lg shadow-indigo-900/50 transition-all hover:scale-105 hover:bg-indigo-500 active:scale-95 sm:h-10 sm:w-10 max-sm:landscape:h-9 max-sm:landscape:w-9"
          >
            {isPlaying ? <Pause className="h-4 w-4 sm:h-5 sm:w-5" /> : <Play className="ml-0.5 h-4 w-4 sm:ml-1 sm:h-5 sm:w-5" />}
          </button>

          <button 
            onClick={() => seekMediaToTimeline(videoDuration)}
            className="text-neutral-400 hover:text-white transition-colors max-sm:landscape:hidden"
            title="Send timeline to end"
          >
            <SkipForward className="h-4 w-4 sm:h-5 sm:w-5" />
          </button>
        </div>

        <div className="flex-1 flex justify-end items-center gap-2 md:gap-4 max-sm:landscape:hidden">
          <button 
            onClick={() => setIsMuted(!isMuted)}
            className={`transition-colors ${isMuted ? 'text-rose-500' : 'text-neutral-400 hover:text-white'}`}
          >
            {isMuted ? <VolumeX className="h-4 w-4 sm:h-5 sm:w-5" /> : <Volume2 className="h-4 w-4 sm:h-5 sm:w-5" />}
          </button>
          <button 
            onClick={toggleFullscreen}
            className="text-neutral-400 hover:text-white transition-colors"
          >
            {isFullscreen ? <Minimize2 className="h-4 w-4 sm:h-5 sm:w-5" /> : <Maximize2 className="h-4 w-4 sm:h-5 sm:w-5" />}
          </button>
        </div>

      </div>
    </div>
  );
}
