import type { NextApiRequest, NextApiResponse } from 'next';
import fs from 'fs';
import path from 'path';
import os from 'os';

// Video exports are routinely larger than Next.js's default API warning limit.
// This route streams the file with full HTTP Range / HEAD support so iOS Safari
// and Chrome's native Download Manager can probe, stream, and resume large files.
export const config = {
  api: { responseLimit: false },
};

const SAFE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const EXPORT_RETENTION_MS = 2 * 60 * 60 * 1000; // Keep finished exports downloadable for 2 hours

function buildDownloadDisposition(rawName: string | string[] | undefined, fallbackId: string): string {
  const fallback = `nexuscut_export_${fallbackId}.mp4`;
  const value = Array.isArray(rawName) ? rawName[0] : rawName;
  if (!value) return `attachment; filename="${fallback}"`;
  const unicodeClean = value
    .replace(/\.mp4$/i, '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '')
    .replace(/\.+$/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 80);
  if (!unicodeClean) return `attachment; filename="${fallback}"`;
  const asciiClean = unicodeClean
    .replace(/[^A-Za-z0-9._-]+/g, '')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
  const asciiFilename = asciiClean ? `${asciiClean}.mp4` : fallback;
  const utf8Filename = `${unicodeClean}.mp4`;
  if (utf8Filename === asciiFilename) {
    return `attachment; filename="${asciiFilename}"`;
  }
  const encodedUtf8 = encodeURIComponent(utf8Filename).replace(
    /['()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${asciiFilename}"; filename*=UTF-8''${encodedUtf8}`;
}

function cleanupExpiredExports(tempDir: string, currentId: string) {
  try {
    const cutoff = Date.now() - EXPORT_RETENTION_MS;
    for (const name of fs.readdirSync(tempDir)) {
      if (!name.startsWith('final_') && !name.startsWith('status_')) continue;
      if (name === `final_${currentId}.mp4` || name === `status_${currentId}.json`) continue;
      const full = path.join(tempDir, name);
      try {
        const st = fs.statSync(full);
        if (st.mtimeMs < cutoff) fs.unlinkSync(full);
      } catch {}
    }
  } catch {}
}

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { id } = req.query;

  if (!id || typeof id !== 'string' || !SAFE_ID_RE.test(id)) {
    return res.status(400).json({ error: 'Invalid Job ID' });
  }

  const tempDir = os.tmpdir();
  const finalPath = path.join(tempDir, `final_${id}.mp4`);

  if (!fs.existsSync(finalPath)) {
    return res.status(404).json({ error: 'File not found or expired' });
  }

  cleanupExpiredExports(tempDir, id);

  try {
    const stat = fs.statSync(finalPath);
    const fileSize = stat.size;
    const contentDisposition = buildDownloadDisposition(req.query.name, id);
    const baseHeaders: Record<string, string | number> = {
      'Content-Type': 'video/mp4',
      'Content-Disposition': contentDisposition,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, max-age=3600',
      'X-Accel-Buffering': 'no',
    };

    const rangeHeader = req.headers.range;
    if (rangeHeader && typeof rangeHeader === 'string' && rangeHeader.startsWith('bytes=')) {
      const [rawStart, rawEnd] = rangeHeader.replace(/^bytes=/, '').split('-');
      let start = rawStart ? Number.parseInt(rawStart, 10) : 0;
      let end = rawEnd ? Number.parseInt(rawEnd, 10) : fileSize - 1;

      if (!rawStart && rawEnd) {
        const suffixLength = Number.parseInt(rawEnd, 10);
        start = Math.max(0, fileSize - suffixLength);
        end = fileSize - 1;
      }

      if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || start >= fileSize || end < start) {
        res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
        res.end();
        return;
      }
      end = Math.min(end, fileSize - 1);
      const chunkSize = end - start + 1;

      res.writeHead(206, {
        ...baseHeaders,
        'Content-Range': `bytes ${start}-${end}/${fileSize}`,
        'Content-Length': chunkSize,
      });
      res.flushHeaders();

      if (req.method === 'HEAD') {
        res.end();
        return;
      }

      const readStream = fs.createReadStream(finalPath, { start, end });
      readStream.on('error', () => {
        if (!res.writableEnded) res.end();
      });
      req.on('close', () => {
        if (!readStream.destroyed) readStream.destroy();
      });
      readStream.pipe(res);
      return;
    }

    res.writeHead(200, {
      ...baseHeaders,
      'Content-Length': fileSize,
    });
    res.flushHeaders();

    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    const readStream = fs.createReadStream(finalPath);
    readStream.on('error', () => {
      if (!res.writableEnded) res.end();
    });
    req.on('close', () => {
      if (!readStream.destroyed) readStream.destroy();
    });
    readStream.pipe(res);
  } catch (error: unknown) {
    console.error('Error serving download:', error);
    if (!res.headersSent) {
      return res.status(500).json({ error: 'Failed to serve download' });
    }
  }
}
