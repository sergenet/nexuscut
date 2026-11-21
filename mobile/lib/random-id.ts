/**
 * Random v4 UUIDs on a runtime that has no Web Crypto.
 *
 * Hermes ships no `crypto` global, and `uuid`'s default build calls
 * `crypto.getRandomValues` directly, so every `uuidv4()` threw
 * "Property 'crypto' doesn't exist" on Android. That broke the install id used
 * by the pre-export allowance read and adding clips in the editor.
 *
 * These ids name local clips and an anonymous install; they are not secrets and
 * never authorize anything, so falling back to Math.random is acceptable. Web
 * Crypto is still used wherever the runtime has it (web build, future Hermes).
 */

type WebCrypto = { getRandomValues?: (bytes: Uint8Array) => Uint8Array };

const fillRandom = (bytes: Uint8Array): void => {
  const webCrypto = (globalThis as { crypto?: WebCrypto }).crypto;
  if (webCrypto && typeof webCrypto.getRandomValues === 'function') {
    webCrypto.getRandomValues(bytes);
    return;
  }
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Math.floor(Math.random() * 256);
  }
};

/** A random v4 UUID, e.g. `9f1c…-…-4…-a…-…`. */
export function randomId(): string {
  const bytes = new Uint8Array(16);
  fillRandom(bytes);
  // Version 4 and RFC 4122 variant bits, so the result is a real v4 UUID.
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
