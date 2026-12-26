// AES (128/192/256; CBC and ECB; PKCS#7 padding) in pure JS.
//
// Matches the Android CryptoModule/AES.java contract used by
// src/utils/nativeModules/crypto.ts:
//   * `text`, `key` and `iv` are base64 strings (iv may be '' for ECB)
//   * result is base64 (no line breaks) for encryption, UTF-8 plaintext for
//     decryption; failures return '' instead of throwing (Java catches all).
//   * mode 'AES/CBC/PKCS7Padding' -> CBC + PKCS#7
//     mode 'AES' or 'AES/ECB/PKCS5Padding' or 'AES/ECB/PKCS7Padding'
//       -> ECB + PKCS#7. Note: Android's Cipher.getInstance("AES") defaults to
//       AES/ECB/PKCS5Padding, so the enum member misleadingly named
//       ECB_128_NoPadding ('AES') actually pads. We reproduce that exactly.
//     mode 'AES/ECB/NoPadding' / 'AES/CBC/NoPadding' -> no padding.
//
// DOM-free and synchronous; works on EdgeHTML 15.

import { base64ToBytes, bytesToBase64, utf8Decode } from '../../../bridge/codec.ts'

const SBOX = new Uint8Array(256)
const INV_SBOX = new Uint8Array(256)
const GF_EXP = new Uint8Array(512)
const GF_LOG = new Uint8Array(256)

;(function initTables(): void {
  // GF(2^8) with polynomial x^8 + x^4 + x^3 + x + 1 (0x11b), generator 3.
  let x = 1
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x
    GF_LOG[x] = i
    // multiply x by 3 = x ^ (x << 1) mod poly
    let t = x << 1
    if (t & 0x100) t ^= 0x11b
    x = (x ^ t) & 0xff
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255]
  GF_LOG[0] = 0

  for (let i = 0; i < 256; i++) {
    let inv = 0
    if (i !== 0) inv = GF_EXP[255 - GF_LOG[i]]
    // affine transform
    let s = inv
    for (let r = 1; r <= 4; r++) s ^= ((inv << r) | (inv >>> (8 - r))) & 0xff
    s ^= 0x63
    SBOX[i] = s & 0xff
    INV_SBOX[s & 0xff] = i
  }
})()

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0
  return GF_EXP[GF_LOG[a] + GF_LOG[b]]
}

function xtime(a: number): number {
  return ((a << 1) ^ (a & 0x80 ? 0x1b : 0)) & 0xff
}

export interface ExpandedKey {
  roundKeys: Uint8Array
  rounds: number
}

/** Expand an AES key (16/24/32 bytes) into round keys. */
export function expandKey(key: Uint8Array): ExpandedKey {
  const nk = key.length
  if (nk !== 16 && nk !== 24 && nk !== 32) throw new Error('Invalid AES key length: ' + nk)
  const nr = nk / 4 + 6
  const totalWords = 4 * (nr + 1)
  const w = new Uint8Array(totalWords * 4)
  w.set(key, 0)
  let rcon = 1
  for (let i = nk; i < totalWords * 4; i += 4) {
    let t0 = w[i - 4]
    let t1 = w[i - 3]
    let t2 = w[i - 2]
    let t3 = w[i - 1]
    const wordIndex = i / 4
    if (wordIndex % (nk / 4) === 0) {
      // RotWord + SubWord + Rcon
      const tmp = t0
      t0 = SBOX[t1] ^ rcon
      t1 = SBOX[t2]
      t2 = SBOX[t3]
      t3 = SBOX[tmp]
      rcon = xtime(rcon)
    } else if (nk > 24 && wordIndex % (nk / 4) === 4) {
      t0 = SBOX[t0]
      t1 = SBOX[t1]
      t2 = SBOX[t2]
      t3 = SBOX[t3]
    }
    w[i] = w[i - nk] ^ t0
    w[i + 1] = w[i - nk + 1] ^ t1
    w[i + 2] = w[i - nk + 2] ^ t2
    w[i + 3] = w[i - nk + 3] ^ t3
  }
  return { roundKeys: w, rounds: nr }
}

function addRoundKey(state: Uint8Array, rk: Uint8Array, round: number): void {
  const off = round * 16
  for (let i = 0; i < 16; i++) state[i] ^= rk[off + i]
}

function subBytes(state: Uint8Array): void {
  for (let i = 0; i < 16; i++) state[i] = SBOX[state[i]]
}

function invSubBytes(state: Uint8Array): void {
  for (let i = 0; i < 16; i++) state[i] = INV_SBOX[state[i]]
}

// State is column-major: state[c*4 + r] = input[r + c*4]... wait: AES input is
// mapped column-major, i.e. s[r][c] = in[r + 4c]. Our flat index = r + 4c.
function shiftRows(state: Uint8Array): void {
  // row 1: shift left 1; row 2: 2; row 3: 3. Index = r + 4c.
  let t = state[1]
  state[1] = state[5]; state[5] = state[9]; state[9] = state[13]; state[13] = t
  t = state[2]; const t2 = state[6]
  state[2] = state[10]; state[6] = state[14]; state[10] = t; state[14] = t2
  t = state[15]
  state[15] = state[11]; state[11] = state[7]; state[7] = state[3]; state[3] = t
}

function invShiftRows(state: Uint8Array): void {
  let t = state[13]
  state[13] = state[9]; state[9] = state[5]; state[5] = state[1]; state[1] = t
  t = state[2]; const t2 = state[6]
  state[2] = state[10]; state[6] = state[14]; state[10] = t; state[14] = t2
  t = state[3]
  state[3] = state[7]; state[7] = state[11]; state[11] = state[15]; state[15] = t
}

function mixColumns(state: Uint8Array): void {
  for (let c = 0; c < 4; c++) {
    const i = c * 4
    const a0 = state[i]
    const a1 = state[i + 1]
    const a2 = state[i + 2]
    const a3 = state[i + 3]
    state[i] = gfMul(a0, 2) ^ gfMul(a1, 3) ^ a2 ^ a3
    state[i + 1] = a0 ^ gfMul(a1, 2) ^ gfMul(a2, 3) ^ a3
    state[i + 2] = a0 ^ a1 ^ gfMul(a2, 2) ^ gfMul(a3, 3)
    state[i + 3] = gfMul(a0, 3) ^ a1 ^ a2 ^ gfMul(a3, 2)
  }
}

function invMixColumns(state: Uint8Array): void {
  for (let c = 0; c < 4; c++) {
    const i = c * 4
    const a0 = state[i]
    const a1 = state[i + 1]
    const a2 = state[i + 2]
    const a3 = state[i + 3]
    state[i] = gfMul(a0, 14) ^ gfMul(a1, 11) ^ gfMul(a2, 13) ^ gfMul(a3, 9)
    state[i + 1] = gfMul(a0, 9) ^ gfMul(a1, 14) ^ gfMul(a2, 11) ^ gfMul(a3, 13)
    state[i + 2] = gfMul(a0, 13) ^ gfMul(a1, 9) ^ gfMul(a2, 14) ^ gfMul(a3, 11)
    state[i + 3] = gfMul(a0, 11) ^ gfMul(a1, 13) ^ gfMul(a2, 9) ^ gfMul(a3, 14)
  }
}

/** Encrypt one 16-byte block. */
export function encryptBlock(input: Uint8Array, key: ExpandedKey): Uint8Array {
  const state = new Uint8Array(16)
  state.set(input)
  addRoundKey(state, key.roundKeys, 0)
  for (let round = 1; round < key.rounds; round++) {
    subBytes(state)
    shiftRows(state)
    mixColumns(state)
    addRoundKey(state, key.roundKeys, round)
  }
  subBytes(state)
  shiftRows(state)
  addRoundKey(state, key.roundKeys, key.rounds)
  return state
}

/** Decrypt one 16-byte block. */
export function decryptBlock(input: Uint8Array, key: ExpandedKey): Uint8Array {
  const state = new Uint8Array(16)
  state.set(input)
  addRoundKey(state, key.roundKeys, key.rounds)
  for (let round = key.rounds - 1; round >= 1; round--) {
    invShiftRows(state)
    invSubBytes(state)
    addRoundKey(state, key.roundKeys, round)
    invMixColumns(state)
  }
  invShiftRows(state)
  invSubBytes(state)
  addRoundKey(state, key.roundKeys, 0)
  return state
}

export function pkcs7Pad(data: Uint8Array): Uint8Array {
  const padLen = 16 - (data.length % 16)
  const out = new Uint8Array(data.length + padLen)
  out.set(data, 0)
  for (let i = data.length; i < out.length; i++) out[i] = padLen
  return out
}

export function pkcs7Unpad(data: Uint8Array): Uint8Array {
  if (!data.length || data.length % 16 !== 0) throw new Error('Invalid padded data length')
  const padLen = data[data.length - 1]
  if (padLen < 1 || padLen > 16) throw new Error('Invalid PKCS#7 padding')
  for (let i = data.length - padLen; i < data.length; i++) {
    if (data[i] !== padLen) throw new Error('Invalid PKCS#7 padding')
  }
  return data.subarray(0, data.length - padLen)
}

export function aesEcbEncryptBytes(data: Uint8Array, keyBytes: Uint8Array, pad: boolean): Uint8Array {
  const key = expandKey(keyBytes)
  const input = pad ? pkcs7Pad(data) : data
  if (input.length % 16 !== 0) throw new Error('Data length must be a multiple of 16 for NoPadding')
  const out = new Uint8Array(input.length)
  for (let off = 0; off < input.length; off += 16) out.set(encryptBlock(input.subarray(off, off + 16), key), off)
  return out
}

export function aesEcbDecryptBytes(data: Uint8Array, keyBytes: Uint8Array, pad: boolean): Uint8Array {
  const key = expandKey(keyBytes)
  if (data.length % 16 !== 0) throw new Error('Ciphertext length must be a multiple of 16')
  const out = new Uint8Array(data.length)
  for (let off = 0; off < data.length; off += 16) out.set(decryptBlock(data.subarray(off, off + 16), key), off)
  return pad ? pkcs7Unpad(out) : out
}

export function aesCbcEncryptBytes(data: Uint8Array, keyBytes: Uint8Array, iv: Uint8Array, pad: boolean): Uint8Array {
  const key = expandKey(keyBytes)
  const input = pad ? pkcs7Pad(data) : data
  if (input.length % 16 !== 0) throw new Error('Data length must be a multiple of 16 for NoPadding')
  const prev = new Uint8Array(16)
  prev.set(iv.subarray(0, 16))
  const out = new Uint8Array(input.length)
  for (let off = 0; off < input.length; off += 16) {
    const block = new Uint8Array(16)
    for (let i = 0; i < 16; i++) block[i] = input[off + i] ^ prev[i]
    const enc = encryptBlock(block, key)
    out.set(enc, off)
    prev.set(enc)
  }
  return out
}

export function aesCbcDecryptBytes(data: Uint8Array, keyBytes: Uint8Array, iv: Uint8Array, pad: boolean): Uint8Array {
  const key = expandKey(keyBytes)
  if (data.length % 16 !== 0) throw new Error('Ciphertext length must be a multiple of 16')
  const prev = new Uint8Array(16)
  prev.set(iv.subarray(0, 16))
  const out = new Uint8Array(data.length)
  for (let off = 0; off < data.length; off += 16) {
    const cipher = data.subarray(off, off + 16)
    const dec = decryptBlock(cipher, key)
    for (let i = 0; i < 16; i++) out[off + i] = dec[i] ^ prev[i]
    prev.set(cipher)
  }
  return pad ? pkcs7Unpad(out) : out
}

interface ParsedMode {
  cbc: boolean
  pad: boolean
}

export function parseAesMode(mode: string): ParsedMode {
  const m = String(mode || '').toUpperCase().replace(/\s+/g, '')
  const cbc = m.indexOf('CBC') !== -1
  // Java's "AES" default and PKCS5/PKCS7 modes all use PKCS#7 padding.
  const pad = m.indexOf('NOPADDING') === -1
  return { cbc, pad }
}

function coerceBytes(value: any): Uint8Array {
  if (value instanceof Uint8Array) return value
  if (typeof ArrayBuffer !== 'undefined' && value instanceof ArrayBuffer) return new Uint8Array(value)
  if (value && typeof value === 'object' && typeof value.length === 'number') {
    // Buffer / array-like
    const out = new Uint8Array(value.length)
    for (let i = 0; i < value.length; i++) out[i] = value[i] & 0xff
    return out
  }
  return base64ToBytes(String(value == null ? '' : value))
}

/** AES encrypt with the CryptoModule/AES.java string contract. Never throws; returns '' on error. */
export function aesEncryptSync(text: any, key: string, iv: string, mode: string): string {
  try {
    const data = coerceBytes(text)
    const keyBytes = base64ToBytes(String(key == null ? '' : key))
    const parsed = parseAesMode(mode)
    let result: Uint8Array
    if (parsed.cbc) {
      const ivBytes = new Uint8Array(16)
      if (iv) {
        const raw = base64ToBytes(String(iv))
        ivBytes.set(raw.subarray(0, 16))
      }
      result = aesCbcEncryptBytes(data, keyBytes, ivBytes, parsed.pad)
    } else {
      result = aesEcbEncryptBytes(data, keyBytes, parsed.pad)
    }
    return bytesToBase64(result)
  } catch (err) {
    return ''
  }
}

/** AES decrypt with the CryptoModule/AES.java string contract. Returns UTF-8 text; '' on error. */
export function aesDecryptSync(text: any, key: string, iv: string, mode: string): string {
  try {
    const data = coerceBytes(text)
    const keyBytes = base64ToBytes(String(key == null ? '' : key))
    const parsed = parseAesMode(mode)
    let result: Uint8Array
    if (parsed.cbc) {
      const ivBytes = new Uint8Array(16)
      if (iv) {
        const raw = base64ToBytes(String(iv))
        ivBytes.set(raw.subarray(0, 16))
      }
      result = aesCbcDecryptBytes(data, keyBytes, ivBytes, parsed.pad)
    } else {
      result = aesEcbDecryptBytes(data, keyBytes, parsed.pad)
    }
    return utf8Decode(result)
  } catch (err) {
    return ''
  }
}
