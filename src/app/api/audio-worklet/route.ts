import { NextResponse } from 'next/server';

// Served same-origin ('self') so the strict Content-Security-Policy allows
// audioCtx.audioWorklet.addModule('/api/audio-worklet') without needing blob:
// in script-src/worker-src.
const WORKLET_SOURCE = `
class PcmRecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._bufferSize = 4096;
    this._buffer = new Float32Array(this._bufferSize);
    this._offset = 0;
    this._active = true;

    this.port.onmessage = (event) => {
      if (event.data === 'flush') {
        this._flush();
        this._active = false;
        this.port.postMessage({ type: 'flushed' });
      }
    };
  }

  _flush() {
    if (this._offset <= 0) return;
    const chunk = this._buffer.slice(0, this._offset);
    let peak = 0;
    for (let i = 0; i < chunk.length; i++) {
      const a = Math.abs(chunk[i]);
      if (a > peak) peak = a;
    }
    this.port.postMessage({ type: 'chunk', samples: chunk, peak }, [chunk.buffer]);
    this._offset = 0;
  }

  process(inputs) {
    if (!this._active) return false;
    const input = inputs[0];
    if (!input || input.length === 0) return true;

    const ch0 = input[0];
    if (!ch0 || ch0.length === 0) return true;
    const ch1 = input.length > 1 ? input[1] : null;

    for (let i = 0; i < ch0.length; i++) {
      this._buffer[this._offset++] = ch1 ? (ch0[i] + ch1[i]) * 0.5 : ch0[i];
      if (this._offset >= this._bufferSize) {
        this._flush();
      }
    }
    return true;
  }
}

registerProcessor('pcm-recorder-processor', PcmRecorderProcessor);
`;

export async function GET() {
  return new NextResponse(WORKLET_SOURCE, {
    status: 200,
    headers: {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
}
