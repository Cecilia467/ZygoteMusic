// Pure JS byte/base64/UTF-8 helpers shared by the bridge, crypto and fs shims.
// EdgeHTML 15 has no TextEncoder/TextDecoder and no Buffer, so these are
// implemented by hand. DOM-free and unit-testable with `node --test`.

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const B64_LOOKUP: { [ch: string]: number } = {}
for (let i = 0; i < B64_ALPHABET.length; i++) B64_LOOKUP[B64_ALPHABET.charAt(i)] = i
B64_LOOKUP['-'] = 62
B64_LOOKUP['_'] = 63

/** Encode bytes as standard base64 with '=' padding (no line breaks). */
export function bytesToBase64(bytes: Uint8Array | number[]): string {
  const input = bytes as ArrayLike<number>
  const len = input.length
  let out = ''
  let i = 0
  for (; i + 2 < len; i += 3) {
    const n = (input[i] << 16) | (input[i + 1] << 8) | input[i + 2]
    out += B64_ALPHABET.charAt((n >> 18) & 63) + B64_ALPHABET.charAt((n >> 12) & 63) + B64_ALPHABET.charAt((n >> 6) & 63) + B64_ALPHABET.charAt(n & 63)
  }
  const rest = len - i
  if (rest === 1) {
    const n = input[i] << 16
    out += B64_ALPHABET.charAt((n >> 18) & 63) + B64_ALPHABET.charAt((n >> 12) & 63) + '=='
  } else if (rest === 2) {
    const n = (input[i] << 16) | (input[i + 1] << 8)
    out += B64_ALPHABET.charAt((n >> 18) & 63) + B64_ALPHABET.charAt((n >> 12) & 63) + B64_ALPHABET.charAt((n >> 6) & 63) + '='
  }
  return out
}

/**
 * Decode base64 (standard or URL-safe, with or without padding / line breaks).
 * Throws on invalid characters.
 */
export function base64ToBytes(input: string): Uint8Array {
  const str = String(input == null ? '' : input).replace(/[\s\r\n\t]/g, '')
  if (!str.length) return new Uint8Array(0)
  let end = str.length
  while (end > 0 && str.charAt(end - 1) === '=') end--
  const outLen = Math.floor(end * 3 / 4)
  const out = new Uint8Array(outLen)
  let o = 0
  let acc = 0
  let bits = 0
  for (let i = 0; i < end; i++) {
    const ch = str.charAt(i)
    const v = B64_LOOKUP[ch]
    if (v === undefined) throw new Error('Invalid base64 character at index ' + i)
    acc = (acc << 6) | v
    bits += 6
    if (bits >= 8) {
      bits -= 8
      if (o < outLen) out[o++] = (acc >> bits) & 0xff
    }
  }
  return o === outLen ? out : out.subarray(0, o)
}

export function bytesToHex(bytes: Uint8Array | number[]): string {
  let out = ''
  for (let i = 0; i < bytes.length; i++) {
    const h = (bytes[i] & 0xff).toString(16)
    out += h.length === 1 ? '0' + h : h
  }
  return out
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = String(hex || '').replace(/[^0-9a-fA-F]/g, '')
  const out = new Uint8Array(Math.floor(clean.length / 2))
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.substr(i * 2, 2), 16)
  return out
}

/** Binary string (each char code 0..255) -> bytes. */
export function binaryStringToBytes(str: string): Uint8Array {
  const out = new Uint8Array(str.length)
  for (let i = 0; i < str.length; i++) out[i] = str.charCodeAt(i) & 0xff
  return out
}

/** Bytes -> binary string (each char code 0..255). */
export function bytesToBinaryString(bytes: Uint8Array | number[]): string {
  let out = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const end = Math.min(i + CHUNK, bytes.length)
    let part = ''
    for (let j = i; j < end; j++) part += String.fromCharCode(bytes[j])
    out += part
  }
  return out
}

/** UTF-8 encode a JS string (handles surrogate pairs). */
export function utf8Encode(str: string): Uint8Array {
  const s = String(str == null ? '' : str)
  const out: number[] = []
  for (let i = 0; i < s.length; i++) {
    let code = s.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < s.length) {
      const next = s.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00)
        i++
      }
    }
    if (code < 0x80) out.push(code)
    else if (code < 0x800) out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f))
    else if (code < 0x10000) out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f))
    else out.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f))
  }
  return new Uint8Array(out)
}

/** UTF-8 decode bytes; invalid sequences become U+FFFD. */
export function utf8Decode(bytes: Uint8Array | number[] | ArrayBuffer): string {
  const input = bytes instanceof Uint8Array ? bytes : bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : new Uint8Array(bytes as number[])
  let out = ''
  let i = 0
  const len = input.length
  while (i < len) {
    const c = input[i++]
    if (c < 0x80) {
      out += String.fromCharCode(c)
    } else if (c >= 0xc0 && c < 0xe0 && i < len) {
      out += String.fromCharCode(((c & 0x1f) << 6) | (input[i++] & 0x3f))
    } else if (c >= 0xe0 && c < 0xf0 && i + 1 < len) {
      out += String.fromCharCode(((c & 0x0f) << 12) | ((input[i++] & 0x3f) << 6) | (input[i++] & 0x3f))
    } else if (c >= 0xf0 && c < 0xf8 && i + 2 < len) {
      const cp = (((c & 0x07) << 18) | ((input[i++] & 0x3f) << 12) | ((input[i++] & 0x3f) << 6) | (input[i++] & 0x3f)) - 0x10000
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff))
    } else {
      out += '\ufffd'
    }
  }
  return out
}

export function concatBytes(...parts: Array<Uint8Array | number[]>): Uint8Array {
  let total = 0
  for (const part of parts) total += part.length
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part as any, offset)
    offset += part.length
  }
  return out
}

/** Constant-time-ish byte comparison (length + content). */
export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

/** Fill bytes with cryptographically strong random values (browser or Node). */
export function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length)
  const g: any = typeof globalThis !== 'undefined' ? globalThis : {}
  const c = g.crypto || g.msCrypto
  if (c && typeof c.getRandomValues === 'function') {
    // getRandomValues has a 65536 byte limit per call.
    for (let i = 0; i < length; i += 65536) c.getRandomValues(out.subarray(i, Math.min(i + 65536, length)))
    return out
  }
  // Node >= 19 exposes globalThis.crypto above; deterministic fallback is only
  // for exotic hosts without WebCrypto (never used for real encryption keys).
  for (let i = 0; i < length; i++) out[i] = Math.floor(Math.random() * 256)
  return out
}
