const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

const REVERSE: Record<string, number> = {};
for (let i = 0; i < ALPHABET.length; i++) REVERSE[ALPHABET[i]] = i;

/** Hermes lacks Buffer; atob/btoa exist but choke on large strings. Chunked, dependency-free. */
export function bytesToBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += ALPHABET[a >> 2] + ALPHABET[((a & 3) << 4) | (b >> 4)];
    out += i + 1 < bytes.length ? ALPHABET[((b & 15) << 2) | (c >> 6)] : "=";
    out += i + 2 < bytes.length ? ALPHABET[c & 63] : "=";
  }
  return out;
}

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/[^A-Za-z0-9+/]/g, "");
  const len = Math.floor((clean.length * 3) / 4);
  const bytes = new Uint8Array(len);
  let j = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = REVERSE[clean[i]];
    const b = REVERSE[clean[i + 1]];
    const c = clean[i + 2] !== undefined ? REVERSE[clean[i + 2]] : 0;
    const d = clean[i + 3] !== undefined ? REVERSE[clean[i + 3]] : 0;
    if (j < len) bytes[j++] = (a << 2) | (b >> 4);
    if (j < len) bytes[j++] = ((b & 15) << 4) | (c >> 2);
    if (j < len) bytes[j++] = ((c & 3) << 6) | d;
  }
  return bytes;
}
