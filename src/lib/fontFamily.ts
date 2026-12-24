import { inflateSync } from 'node:zlib';

/**
 * Read the family name out of a TTF, OTF or WOFF font file.
 *
 * The editor's browser preview can call a brand font anything through
 * @font-face, but FFmpeg/libass matches fonts by the family name stored inside
 * the font file. Exporting with a made-up alias makes libass silently fall back
 * to a system font, so the real family is extracted here instead.
 */
export function extractFontFamilyName(bytes: Uint8Array): string | null {
  const buffer = Buffer.from(bytes);
  if (buffer.length < 12) return null;

  const signature = buffer.toString('latin1', 0, 4);
  let nameTable: Buffer | null = null;

  if (signature === 'wOFF') {
    if (buffer.length < 44) return null;
    const numTables = buffer.readUInt16BE(12);
    for (let i = 0; i < numTables; i += 1) {
      const record = 44 + i * 20;
      if (record + 20 > buffer.length) break;
      if (buffer.toString('latin1', record, record + 4) !== 'name') continue;
      const offset = buffer.readUInt32BE(record + 4);
      const compressedLength = buffer.readUInt32BE(record + 8);
      const originalLength = buffer.readUInt32BE(record + 12);
      if (offset + compressedLength > buffer.length) return null;
      let table = buffer.subarray(offset, offset + compressedLength);
      if (compressedLength < originalLength) {
        try {
          table = inflateSync(table);
        } catch {
          return null;
        }
      }
      nameTable = Buffer.from(table);
      break;
    }
  } else if (signature === 'wOF2') {
    // WOFF2 stores the name table Brotli-compressed with a different directory
    // layout. Callers fall back to a preset font instead of failing an export.
    return null;
  } else if (
    signature === 'OTTO' ||
    signature === 'true' ||
    signature === 'typ1' ||
    buffer.readUInt32BE(0) === 0x00010000
  ) {
    const numTables = buffer.readUInt16BE(4);
    for (let i = 0; i < numTables; i += 1) {
      const record = 12 + i * 16;
      if (record + 16 > buffer.length) break;
      if (buffer.toString('latin1', record, record + 4) !== 'name') continue;
      const offset = buffer.readUInt32BE(record + 8);
      const length = buffer.readUInt32BE(record + 12);
      if (offset + length > buffer.length) return null;
      nameTable = buffer.subarray(offset, offset + length);
      break;
    }
  } else {
    return null;
  }

  if (!nameTable || nameTable.length < 6) return null;
  const count = nameTable.readUInt16BE(2);
  const stringOffset = nameTable.readUInt16BE(4);
  const candidates: Array<{ score: number; value: string }> = [];

  for (let i = 0; i < count; i += 1) {
    const record = 6 + i * 12;
    if (record + 12 > nameTable.length) break;
    const platformId = nameTable.readUInt16BE(record);
    const languageId = nameTable.readUInt16BE(record + 4);
    const nameId = nameTable.readUInt16BE(record + 6);
    const length = nameTable.readUInt16BE(record + 8);
    const offset = nameTable.readUInt16BE(record + 10);
    if (nameId !== 1 && nameId !== 16) continue;

    const start = stringOffset + offset;
    if (start + length > nameTable.length) continue;
    const raw = nameTable.subarray(start, start + length);

    let value: string;
    if (platformId === 0 || platformId === 3) {
      const even = raw.length - (raw.length % 2);
      const swapped = Buffer.allocUnsafe(even);
      for (let j = 0; j < even; j += 2) {
        swapped[j] = raw[j + 1];
        swapped[j + 1] = raw[j];
      }
      value = swapped.toString('utf16le');
    } else {
      value = raw.toString('latin1');
    }
    value = value.replace(/\0/g, '').trim();
    if (!value) continue;

    const score =
      (platformId === 3 ? 100 : platformId === 0 ? 90 : 60) +
      (nameId === 16 ? 20 : 0) +
      (platformId === 3 && languageId === 0x0409 ? 10 : platformId === 1 && languageId === 0 ? 5 : 0);
    candidates.push({ score, value });
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.value ?? null;
}
