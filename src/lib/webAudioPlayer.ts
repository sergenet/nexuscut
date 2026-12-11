/**
 * Web Audio playback manager for timeline audio tracks.
 *
 * Why this is required on iOS Safari:
 * iOS WebKit enforces a single active unmuted HTMLMediaElement at a time.
 * Playing an unmuted <audio> element alongside an unmuted <video> element
 * causes iOS to automatically pause one of them ("video plays with no audio,
 * or audio plays with no video"). Playing timeline audio clips through Web
 * Audio (AudioBufferSourceNode + GainNode) never conflicts with <video> and
 * also unlocks real volume control on iOS where HTMLMediaElement.volume is
 * read-only.
 */

let sharedCtx: AudioContext | null = null;
const bufferCache = new Map<string, Promise<AudioBuffer | null>>();

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  return (
    window.AudioContext ||
    (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ||
    null
  );
}

export function getPlaybackAudioContext(): AudioContext | null {
  if (sharedCtx && sharedCtx.state !== 'closed') return sharedCtx;
  const Ctor = getAudioContextConstructor();
  if (!Ctor) return null;
  try {
    sharedCtx = new Ctor();
    return sharedCtx;
  } catch {
    return null;
  }
}

/**
 * Must be called synchronously inside a user tap/click handler (e.g. Play)
 * so iOS Safari unlocks the AudioContext before playback begins.
 */
export function unlockWebAudioPlayback(): void {
  const ctx = getPlaybackAudioContext();
  if (!ctx) return;
  if (ctx.state !== 'running') {
    ctx.resume().catch(() => {});
  }
}

/**
 * Suspend playback AudioContext while recording a microphone voiceover so
 * iOS AVAudioSession has zero competing output contexts.
 */
export function suspendWebAudioPlayback(): void {
  if (sharedCtx && sharedCtx.state === 'running') {
    sharedCtx.suspend().catch(() => {});
  }
}

export function loadDecodedAudioBuffer(src: string): Promise<AudioBuffer | null> {
  if (!src) return Promise.resolve(null);
  const existing = bufferCache.get(src);
  if (existing) return existing;

  const task = (async (): Promise<AudioBuffer | null> => {
    const ctx = getPlaybackAudioContext();
    if (!ctx) return null;
    try {
      const response = await fetch(src);
      if (!response.ok) return null;
      const arrayBuffer = await response.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
      return decoded;
    } catch (err) {
      console.warn('Web Audio decode fallback to <audio>:', err);
      return null;
    }
  })();

  bufferCache.set(src, task);
  return task;
}
