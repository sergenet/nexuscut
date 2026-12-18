import type { NextApiRequest, NextApiResponse } from 'next';
import fs from 'fs';
import os from 'os';
import path from 'path';

export const config = {
  api: {
    bodyParser: false,
    responseLimit: false,
  },
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_CHUNK_BYTES = 10 * 1024 * 1024; // 10 MB per chunk
const MAX_TOTAL_BYTES = 1024 * 1024 * 1024; // 1 GB per uploaded file
const CHUNK_PREFIX = 'nexuscut-upload-';

function cleanupStaleUploads() {
  try {
    const tmpDir = os.tmpdir();
    const cutoff = Date.now() - 2 * 60 * 60 * 1000;
    for (const name of fs.readdirSync(tmpDir)) {
      if (!name.startsWith(CHUNK_PREFIX)) continue;
      const full = path.join(tmpDir, name);
      try {
        const st = fs.statSync(full);
        if (st.mtimeMs < cutoff) fs.unlinkSync(full);
      } catch {}
    }
  } catch {}
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const uploadId = String(req.headers['x-upload-id'] || '').trim();
  const chunkIndex = Number(req.headers['x-chunk-index']);
  const totalChunks = Number(req.headers['x-total-chunks']);

  if (!UUID_RE.test(uploadId)) {
    return res.status(400).json({ error: 'Invalid upload ID.' });
  }
  if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || !Number.isInteger(totalChunks) || totalChunks < 1 || chunkIndex >= totalChunks) {
    return res.status(400).json({ error: 'Invalid chunk range.' });
  }
  if (req.headers['content-length'] === '0') {
    return res.status(400).json({ code: 'EMPTY_CHUNK', error: 'Received an empty upload chunk.' });
  }

  if (chunkIndex === 0) {
    cleanupStaleUploads();
  }

  const destPath = path.join(os.tmpdir(), `${CHUNK_PREFIX}${uploadId}`);
  const existingSize = chunkIndex > 0 && fs.existsSync(destPath) ? fs.statSync(destPath).size : 0;
  if (existingSize >= MAX_TOTAL_BYTES) {
    return res.status(413).json({ error: 'This video is larger than the 1 GB upload limit.' });
  }

  try {
    const chunks: Buffer[] = [];
    let received = 0;

    await new Promise<void>((resolve, reject) => {
      req.on('data', (buf: Buffer) => {
        received += buf.length;
        if (received > MAX_CHUNK_BYTES) {
          reject(new Error('Upload chunk exceeded size limit.'));
          return;
        }
        if (existingSize + received > MAX_TOTAL_BYTES) {
          reject(new Error('This video is larger than the 1 GB upload limit.'));
          return;
        }
        chunks.push(buf);
      });
      req.on('end', () => resolve());
      req.on('aborted', () => reject(new Error('Upload chunk was interrupted.')));
      req.on('error', reject);
    });

    if (received === 0) {
      return res.status(400).json({ code: 'EMPTY_CHUNK', error: 'Received an empty upload chunk.' });
    }

    const payload = Buffer.concat(chunks, received);
    if (chunkIndex === 0) {
      await fs.promises.writeFile(destPath, payload);
    } else {
      await fs.promises.appendFile(destPath, payload);
    }

    return res.status(200).json({ ok: true, bytesWritten: received, totalBytes: existingSize + received });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    const status = /1 GB/.test(message) ? 413 : 400;
    return res.status(status).json({ error: message });
  }
}
