// MD5 (pure JS, synchronous) used by react-native-quick-md5's stringMd5 and
// by the user API runtime helpers. DOM-free.
//
// Note: stringMd5 hashes the UTF-8 bytes of the string (matching SparkMD5's
// `append(string)` and the Android native module). binaryMd5 in the quick-md5
// shim handles the binary-string/ArrayBuffer variants.

import { utf8Encode } from '../../../bridge/codec.ts'

const S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
]

const K = new Array<number>(64)
for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0

function rotl(x: number, c: number): number {
  return ((x << c) | (x >>> (32 - c))) >>> 0
}

/** MD5 of raw bytes -> 16-byte digest. */
export function md5Bytes(bytes: Uint8Array | number[]): Uint8Array {
  const input = bytes as ArrayLike<number>
  const len = input.length
  const bitLenLo = (len << 3) >>> 0
  const bitLenHi = Math.floor(len / 0x20000000)
  const total = ((len + 8 + 63) >> 6) << 6
  const msg = new Uint8Array(total)
  for (let i = 0; i < len; i++) msg[i] = input[i]
  msg[len] = 0x80
  msg[total - 8] = bitLenLo & 0xff
  msg[total - 7] = (bitLenLo >>> 8) & 0xff
  msg[total - 6] = (bitLenLo >>> 16) & 0xff
  msg[total - 5] = (bitLenLo >>> 24) & 0xff
  msg[total - 4] = bitLenHi & 0xff
  msg[total - 3] = (bitLenHi >>> 8) & 0xff
  msg[total - 2] = (bitLenHi >>> 16) & 0xff
  msg[total - 1] = (bitLenHi >>> 24) & 0xff

  let a0 = 0x67452301
  let b0 = 0xefcdab89
  let c0 = 0x98badcfe
  let d0 = 0x10325476
  const m = new Array<number>(16)

  for (let offset = 0; offset < total; offset += 64) {
    for (let i = 0; i < 16; i++) {
      const j = offset + i * 4
      m[i] = (msg[j] | (msg[j + 1] << 8) | (msg[j + 2] << 16) | (msg[j + 3] << 24)) >>> 0
    }
    let a = a0
    let b = b0
    let c = c0
    let d = d0
    for (let i = 0; i < 64; i++) {
      let f: number
      let g: number
      if (i < 16) {
        f = (b & c) | (~b & d)
        g = i
      } else if (i < 32) {
        f = (d & b) | (~d & c)
        g = (5 * i + 1) % 16
      } else if (i < 48) {
        f = b ^ c ^ d
        g = (3 * i + 5) % 16
      } else {
        f = c ^ (b | ~d)
        g = (7 * i) % 16
      }
      const tmp = d
      d = c
      c = b
      b = (b + rotl((a + f + K[i] + m[g]) >>> 0, S[i])) >>> 0
      a = tmp
    }
    a0 = (a0 + a) >>> 0
    b0 = (b0 + b) >>> 0
    c0 = (c0 + c) >>> 0
    d0 = (d0 + d) >>> 0
  }

  const out = new Uint8Array(16)
  const words = [a0, b0, c0, d0]
  for (let i = 0; i < 4; i++) {
    out[i * 4] = words[i] & 0xff
    out[i * 4 + 1] = (words[i] >>> 8) & 0xff
    out[i * 4 + 2] = (words[i] >>> 16) & 0xff
    out[i * 4 + 3] = (words[i] >>> 24) & 0xff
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

/** Lower-case hex MD5 of the UTF-8 bytes of `data`. */
export function md5Hex(data: string): string {
  return toHex(md5Bytes(utf8Encode(String(data == null ? '' : data))))
}

/** Lower-case hex MD5 of raw bytes. */
export function md5HexBytes(bytes: Uint8Array | number[]): string {
  return toHex(md5Bytes(bytes))
}
