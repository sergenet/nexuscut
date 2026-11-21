import { NextResponse } from 'next/server';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { promises as fs } from 'fs';
import path from 'path';
import os from 'os';

const execFileAsync = promisify(execFile);
const MAX_VIDEO_BYTES = 250 * 1024 * 1024;
const pythonExecutable = process.env.PYTHON_EXECUTABLE || (process.platform === 'win32' ? 'python' : 'python3');

export async function POST(req: Request) {
  try {
    const formData = await req.formData();
    const videoFile = formData.get('video');
    if (!(videoFile instanceof File)) {
      return NextResponse.json({ error: 'No video file provided' }, { status: 400 });
    }
    if (videoFile.size > MAX_VIDEO_BYTES) {
      return NextResponse.json({ error: 'Video must be 250 MB or smaller.' }, { status: 413 });
    }

    const tmpDir = path.join(os.tmpdir(), 'nexuscut_ai');
    await fs.mkdir(tmpDir, { recursive: true });

    // One stamp for the pair, so input and output always belong to the same job
    // even when two requests arrive inside the same millisecond.
    const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const inputPath = path.join(tmpDir, `input_${stamp}.mp4`);
    const outputPath = path.join(tmpDir, `output_${stamp}.mp4`);

    const pythonScript = path.join(process.cwd(), 'src', 'ai', 'remove_bg.py');

    try {
      const arrayBuffer = await videoFile.arrayBuffer();
      await fs.writeFile(inputPath, Buffer.from(arrayBuffer));

      // The Python script will handle processing the video
      await execFileAsync(pythonExecutable, [pythonScript, inputPath, outputPath], {
        timeout: 5 * 60 * 1000,
        maxBuffer: 1024 * 1024,
      });

      const outputBuffer = await fs.readFile(outputPath);

      return new NextResponse(outputBuffer, {
        status: 200,
        headers: {
          'Content-Type': 'video/mp4',
          'Content-Disposition': 'attachment; filename="removed_bg.mp4"'
        }
      });
    } finally {
      // Always clean up, including when Python exits non-zero, times out, or the
      // request is aborted mid-render. Without this every failed job left both the
      // upload and the render behind in os.tmpdir() permanently.
      await fs.unlink(inputPath).catch(() => {});
      await fs.unlink(outputPath).catch(() => {});
    }

  } catch (error: unknown) {
    console.error('Smart Tool Error:', error);
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Processing failed' }, { status: 500 });
  }
}
