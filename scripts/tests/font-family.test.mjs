/**
 * libass matches fonts by the family stored inside the file, not by the URL or
 * filename. A Brand Kit's custom font therefore has to be inspected before the
 * export writes the ASS caption font name.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractFontFamilyName } from '../../src/lib/fontFamily.ts';

function buildSfntWithFamily(familyName) {
  const value = Buffer.from(familyName, 'utf16le');
  const swapped = Buffer.alloc(value.length);
  for (let i = 0; i < value.length; i += 2) {
    swapped[i] = value[i + 1];
    swapped[i + 1] = value[i];
  }
  // One Windows Unicode English (platform 3, language 0x0409) nameID 1 record.
  const nameTable = Buffer.alloc(6 + 12 + swapped.length);
  nameTable.writeUInt16BE(0, 0); // format
  nameTable.writeUInt16BE(1, 2); // count
  nameTable.writeUInt16BE(6 + 12, 4); // stringOffset
  nameTable.writeUInt16BE(3, 6); // platformID
  nameTable.writeUInt16BE(1, 8); // encodingID
  nameTable.writeUInt16BE(0x0409, 10); // languageID
  nameTable.writeUInt16BE(1, 12); // nameID = family
  nameTable.writeUInt16BE(swapped.length, 14);
  nameTable.writeUInt16BE(0, 16); // string offset within name table
  swapped.copy(nameTable, 18);

  const tableOffset = 12 + 16;
  const header = Buffer.alloc(tableOffset);
  header.writeUInt32BE(0x00010000, 0);
  header.writeUInt16BE(1, 4);
  header.write('name', 12, 'latin1');
  header.writeUInt32BE(tableOffset, 20);
  header.writeUInt32BE(nameTable.length, 24);
  return Buffer.concat([header, nameTable]);
}

test('extracts the inner family name from a TrueType font', () => {
  const font = buildSfntWithFamily('Client Sans');
  assert.equal(extractFontFamilyName(font), 'Client Sans');
});

test('returns null for a file that is not a supported font', () => {
  assert.equal(extractFontFamilyName(Buffer.from('<html>not a font</html>')), null);
  assert.equal(extractFontFamilyName(Buffer.alloc(0)), null);
});
