const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

/**
 * A random id made on the client, so a new row can appear at once without asking a server.
 * 16 characters of base 36 is about 82 bits.
 */
export function newId(prefix = ''): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  let out = '';
  // 252 is the largest multiple of 36 under 256; bytes above it are skipped to keep the draw even.
  for (const b of bytes) if (b < 252) out += ALPHABET[b % 36];
  while (out.length < 16) out += ALPHABET[Math.floor(Math.random() * 36)];
  return prefix + out.slice(0, 16);
}
