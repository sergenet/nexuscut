/**
 * Continuous Web Audio PCM voiceover recorder designed for iPhone Safari,
 * Android Chrome/Samsung Internet, and Desktop browsers.
 *
 * Why this replaces MediaRecorder for voiceover:
 * 1. iOS Safari's MediaRecorder only outputs fragmented audio/mp4 (AAC) and
 *    frequently drops/chops frames when a <video> preview plays concurrently.
 * 2. Default getUserMedia({ audio: true }) enables hardware echoCancellation,
 *    putting iPhones into VPIO telephony mode and Android into VOICE_COMMUNICATION
 *    mode, which severely degrades voice clarity and aggressively gates syllables.
 * 3. Direct PCM capture via AudioWorklet (with ScriptProcessor fallback) captures
 *    every sample continuously on the Web Audio thread and encodes directly to a
 *    pristine 16-bit mono WAV file without lossy re-encoding.
 */

export interface VoiceoverRecordingResult {
  file: File;
  duration: number;
  sampleRate: number;
  hadAudio: boolean;
}

export interface ActiveVoiceoverRecorder {
  stop: (label: string) => Promise<VoiceoverRecordingResult>;
  cancel: () => void;
}

interface StartOptions {
  onLevel?: (level0to100: number) => void;
}

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  return (
    window.AudioContext ||
    (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ||
    null
  );
}

/**
 * Light studio conditioning with zero noise-gating (so speech is never chopped):
 * - Removes DC offset
 * - Gentle 70 Hz 1-pole high-pass filter to remove handheld phone rumble/pops
 * - Safe peak normalization to -1 dBFS (capped at +13 dB) so unprocessed phone
 *   mics sound full and clear without AGC pumping
 * - 15 ms fade-in / fade-out to remove tap clicks at start and end
 */
function conditionMonoPcm(raw: Float32Array, sampleRate: number): Float32Array {
  const n = raw.length;
  if (n === 0) return raw;

  const out = new Float32Array(n);

  // 1) Remove DC offset
  let sum = 0;
  for (let i = 0; i < n; i++) sum += raw[i];
  const mean = sum / n;

  // 2) Gentle 70 Hz first-order high-pass filter
  const rc = 1 / (2 * Math.PI * 70);
  const dt = 1 / sampleRate;
  const alpha = rc / (rc + dt);
  let prevIn = 0;
  let prevOut = 0;
  let peak = 0;

  for (let i = 0; i < n; i++) {
    const x = raw[i] - mean;
    const y = alpha * (prevOut + x - prevIn);
    prevIn = x;
    prevOut = y;
    out[i] = y;
    const absY = Math.abs(y);
    if (absY > peak) peak = absY;
  }

  // 3) Gentle peak normalization (only if real signal above noise floor)
  if (peak > 0.004) {
    const targetPeak = 0.89; // -1 dBFS
    const gain = Math.min(4.5, targetPeak / peak); // cap at +13 dB
    if (Math.abs(gain - 1) > 0.03) {
      for (let i = 0; i < n; i++) {
        out[i] = Math.max(-1, Math.min(1, out[i] * gain));
      }
    }
  }

  // 4) 15 ms fade-in / fade-out
  const fadeSamples = Math.min(Math.floor(sampleRate * 0.015), Math.floor(n / 4));
  for (let i = 0; i < fadeSamples; i++) {
    const w = i / fadeSamples;
    out[i] *= w;
    out[n - 1 - i] *= w;
  }

  return out;
}

export function encodePcmToMonoWav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const length = samples.length;
  const buffer = new ArrayBuffer(44 + length * 2);
  const view = new DataView(buffer);
  const writeString = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) {
      view.setUint8(offset + i, value.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + length * 2, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, length * 2, true);

  for (let i = 0; i < length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  }
  return buffer;
}

async function requestCleanMicStream(): Promise<MediaStream> {
  // Disable telephony voice-processing (AEC/NS/AGC) so iOS avoids VPIO call
  // mode and Android avoids narrowband VOICE_COMMUNICATION mode. Preview
  // playback is muted while recording so echo cancellation is unnecessary.
  const cleanConstraints: MediaStreamConstraints = {
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: { ideal: 1 },
      sampleRate: { ideal: 48000 },
    },
  };

  try {
    return await navigator.mediaDevices.getUserMedia(cleanConstraints);
  } catch (err) {
    // Never mask permission denial or missing hardware
    if (
      err instanceof DOMException &&
      (err.name === 'NotAllowedError' ||
        err.name === 'NotFoundError' ||
        err.name === 'NotReadableError' ||
        err.name === 'SecurityError')
    ) {
      throw err;
    }
    return navigator.mediaDevices.getUserMedia({ audio: true });
  }
}

export async function startVoiceoverCapture(options: StartOptions = {}): Promise<ActiveVoiceoverRecorder> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Voice recording is not supported by this browser.');
  }

  const AudioContextCtor = getAudioContextConstructor();
  if (!AudioContextCtor) {
    throw new Error('Web Audio recording is not supported by this browser.');
  }

  // Create and kick-start AudioContext synchronously within the user's tap
  // gesture so iOS Safari unlocks audio capture reliably.
  const audioCtx = new AudioContextCtor();
  audioCtx.resume().catch(() => {});

  let stream: MediaStream;
  try {
    stream = await requestCleanMicStream();
  } catch (err) {
    audioCtx.close().catch(() => {});
    throw err;
  }

  // On iOS Safari, the microphone permission prompt can suspend/interrupt the
  // AudioContext. Explicitly resume after getUserMedia resolves.
  if (audioCtx.state !== 'running') {
    await audioCtx.resume().catch(() => {});
  }

  const chunks: Float32Array[] = [];
  let totalSamples = 0;
  let stopped = false;

  const handleStateChange = () => {
    if (!stopped && audioCtx.state !== 'running') {
      audioCtx.resume().catch(() => {});
    }
  };
  audioCtx.addEventListener('statechange', handleStateChange);

  const source = audioCtx.createMediaStreamSource(stream);
  // Zero-gain sink keeps WebKit & Chromium pulling frames without speaker feedback.
  const silentGain = audioCtx.createGain();
  silentGain.gain.value = 0;
  silentGain.connect(audioCtx.destination);

  let workletNode: AudioWorkletNode | null = null;
  let scriptNode: ScriptProcessorNode | null = null;
  let flushResolve: (() => void) | null = null;

  const reportPeak = (peak: number) => {
    if (!options.onLevel) return;
    // Perceptual scaling so normal speech fills 35-85% of the bar
    const scaled = Math.min(100, Math.round(Math.pow(Math.min(1, peak * 2.5), 0.6) * 100));
    options.onLevel(scaled);
  };

  let usedWorklet = false;
  if (audioCtx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
    try {
      await audioCtx.audioWorklet.addModule('/api/audio-worklet');
      workletNode = new AudioWorkletNode(audioCtx, 'pcm-recorder-processor', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 1,
      });
      workletNode.port.onmessage = (event: MessageEvent) => {
        const data = event.data;
        if (!data) return;
        if (data.type === 'chunk' && data.samples instanceof Float32Array) {
          chunks.push(data.samples);
          totalSamples += data.samples.length;
          reportPeak(typeof data.peak === 'number' ? data.peak : 0);
        } else if (data.type === 'flushed' && flushResolve) {
          flushResolve();
          flushResolve = null;
        }
      };
      source.connect(workletNode);
      workletNode.connect(silentGain);
      usedWorklet = true;
    } catch (workletErr) {
      console.warn('AudioWorklet unavailable, using ScriptProcessor fallback:', workletErr);
    }
  }

  if (!usedWorklet) {
    // 4096-sample buffer prevents mobile main-thread dropouts when AudioWorklet isn't available.
    scriptNode = audioCtx.createScriptProcessor(4096, 1, 1);
    scriptNode.onaudioprocess = (event) => {
      if (stopped) return;
      const inputBuffer = event.inputBuffer;
      const ch0 = inputBuffer.getChannelData(0);
      const ch1 = inputBuffer.numberOfChannels > 1 ? inputBuffer.getChannelData(1) : null;
      const copy = new Float32Array(ch0.length);
      let peak = 0;
      for (let i = 0; i < ch0.length; i++) {
        const s = ch1 ? (ch0[i] + ch1[i]) * 0.5 : ch0[i];
        copy[i] = s;
        const a = Math.abs(s);
        if (a > peak) peak = a;
      }
      chunks.push(copy);
      totalSamples += copy.length;
      reportPeak(peak);
    };
    source.connect(scriptNode);
    scriptNode.connect(silentGain);
  }

  const cleanup = () => {
    audioCtx.removeEventListener('statechange', handleStateChange);
    try { source.disconnect(); } catch {}
    try { workletNode?.disconnect(); } catch {}
    try { scriptNode?.disconnect(); } catch {}
    try { silentGain.disconnect(); } catch {}
    stream.getTracks().forEach((track) => track.stop());
    audioCtx.close().catch(() => {});
  };

  return {
    stop: async (label: string): Promise<VoiceoverRecordingResult> => {
      if (stopped) {
        return {
          file: new File([encodePcmToMonoWav(new Float32Array(0), audioCtx.sampleRate || 48000)], `${label}.wav`, { type: 'audio/wav' }),
          duration: 0,
          sampleRate: audioCtx.sampleRate || 48000,
          hadAudio: false,
        };
      }
      stopped = true;

      if (workletNode) {
        await new Promise<void>((resolve) => {
          flushResolve = resolve;
          const timeout = window.setTimeout(() => {
            flushResolve = null;
            resolve();
          }, 150);
          const origResolve = resolve;
          flushResolve = () => {
            window.clearTimeout(timeout);
            origResolve();
          };
          try {
            workletNode?.port.postMessage('flush');
          } catch {
            window.clearTimeout(timeout);
            flushResolve = null;
            resolve();
          }
        });
      }

      const sampleRate = audioCtx.sampleRate || 48000;
      cleanup();

      const merged = new Float32Array(totalSamples);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.length;
      }

      const conditioned = conditionMonoPcm(merged, sampleRate);
      const wavBuffer = encodePcmToMonoWav(conditioned, sampleRate);
      const file = new File([wavBuffer], `${label}.wav`, { type: 'audio/wav' });
      const duration = totalSamples > 0 ? totalSamples / sampleRate : 0;

      return {
        file,
        duration,
        sampleRate,
        hadAudio: totalSamples > 0,
      };
    },

    cancel: () => {
      if (stopped) return;
      stopped = true;
      cleanup();
    },
  };
}
