// SHA-1 (pure JS, synchronous). Matches CryptoModule.sha1 (hex of UTF-8 bytes)
// and is also used by RSASSA/OAEP helpers.
// DOM-free, no dependencies.

import { utf8Encode } from '../../../bridge/codec.ts'

function rotl(n: number, s: number): number {
  return (n << s) | (n >>> (32 - s))
}

/** SHA-1 of raw bytes -> 20-byte digest. */
export function sha1Bytes(bytes: Uint8Array | number[]): Uint8Array {
  const input = bytes as ArrayLike<number>
  const len = input.length
  // Message length in bits as a 64-bit big-endian value (high word, low word).
  const bitLenHi = Math.floor(len / 0x20000000)
  const bitLenLo = (len << 3) >>> 0
  const total = ((len + 9 + 63) >> 6) << 6
  const msg = new Uint8Array(total)
  for (let i = 0; i < len; i++) msg[i] = input[i]
  msg[len] = 0x80
  msg[total - 8] = (bitLenHi >>> 24) & 0xff
  msg[total - 7] = (bitLenHi >>> 16) & 0xff
  msg[total - 6] = (bitLenHi >>> 8) & 0xff
  msg[total - 5] = bitLenHi & 0xff
  msg[total - 4] = (bitLenLo >>> 24) & 0xff
  msg[total - 3] = (bitLenLo >>> 16) & 0xff
  msg[total - 2] = (bitLenLo >>> 8) & 0xff
  msg[total - 1] = bitLenLo & 0xff

  let h0 = 0x67452301
  let h1 = 0xefcdab89
  let h2 = 0x98badcfe
  let h3 = 0x10325476
  let h4 = 0xc3d2e1f0
  const w = new Array<number>(80)

  for (let offset = 0; offset < total; offset += 64) {
    for (let i = 0; i < 16; i++) {
      const j = offset + i * 4
      w[i] = ((msg[j] << 24) | (msg[j + 1] << 16) | (msg[j + 2] << 8) | msg[j + 3]) >>> 0
    }
    for (let i = 16; i < 80; i++) {
      w[i] = rotl(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1) >>> 0
    }
    let a = h0
    let b = h1
    let c = h2
    let d = h3
    let e = h4
    for (let i = 0; i < 80; i++) {
      let f: number
      let k: number
      if (i < 20) {
        f = (b & c) | (~b & d)
        k = 0x5a827999
      } else if (i < 40) {
        f = b ^ c ^ d
        k = 0x6ed9eba1
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d)
        k = 0x8f1bbcdc
      } else {
        f = b ^ c ^ d
        k = 0xca62c1d6
      }
      const temp = (rotl(a, 5) + f + e + k + w[i]) >>> 0
      e = d
      d = c
      c = rotl(b, 30) >>> 0
      b = a
      a = temp
    }
    h0 = (h0 + a) >>> 0
    h1 = (h1 + b) >>> 0
    h2 = (h2 + c) >>> 0
    h3 = (h3 + d) >>> 0
    h4 = (h4 + e) >>> 0
  }

  const out = new Uint8Array(20)
  const hs = [h0, h1, h2, h3, h4]
  for (let i = 0; i < 5; i++) {
    out[i * 4] = (hs[i] >>> 24) & 0xff
    out[i * 4 + 1] = (hs[i] >>> 16) & 0xff
    out[i * 4 + 2] = (hs[i] >>> 8) & 0xff
    out[i * 4 + 3] = hs[i] & 0xff
  }
  return out
}

function toHex(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i++) {
    const h = bytes[i].toString(16)
    out += h.length === 1 ? '0' + h : h
  }
  return out
}

/** Lower-case hex SHA-1 of the UTF-8 encoding of `text`. */
export function sha1Hex(text: string): string {
  return toHex(sha1Bytes(utf8Encode(String(text == null ? '' : text))))
}
