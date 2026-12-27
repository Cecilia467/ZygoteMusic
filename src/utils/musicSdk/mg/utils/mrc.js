// Migu's MRC lyric payload is encrypted with a 64-bit TEA variant.
//
// The original implementation used BigInt literals (unsupported by EdgeHTML 15
// on Windows 10 Mobile 1703); the big-integer fallback then took ~6.5 s on the
// UWP main thread for a typical 32 KB lyric, freezing the whole UI. The hot
// loop below does the same signed 64-bit arithmetic with two 32-bit halves,
// which is byte-for-byte identical but fast enough to stay under a few ms on
// EdgeHTML 15/18 as well as Android/Hermes.
const DELTA_LO = 2654435769
const MIN_LENGTH = 32
const MAX = '9223372036854775807'
const MIN = '-9223372036854775808'

// 64-bit keys split into [low, high] 32-bit halves (same values as the former
// decimal big-integer array).
const KEY_LO = [0x0061006b, 0x0061006b, 0x00320031, 0x006f0063, 0x00640069, 0x00740067, 0x0074006e, 0x0068006e, 0x00690074]
const KEY_HI = [0x00610072, 0x0040006c, 0x00510033, 0x0079006d, 0x006e006f, 0x00610069, 0x00610069, 0x006f0061, 0x0067006e]

const parseChunks = (data) => {
  const length = Math.floor(data.length / 16)
  const lo = new Uint32Array(length)
  const hi = new Uint32Array(length)
  for (let i = 0; i < length; i++) {
    const start = i * 16
    hi[i] = parseInt(data.substring(start, start + 8), 16) >>> 0
    lo[i] = parseInt(data.substring(start + 8, start + 16), 16) >>> 0
  }
  return { lo, hi, length }
}

const teaDecrypt = (lo, hi, length) => {
  if (length < 1) return
  let j2lo = lo[0]
  let j2hi = hi[0]
  // 6 + floor(52 / length) rounds, multiplied by DELTA. The product stays well
  // below 2^53, so plain Number arithmetic is exact before splitting it.
  const rounds = 6 + Math.floor(52 / length)
  const total = rounds * DELTA_LO
  let j3lo = total >>> 0
  let j3hi = Math.floor(total / 4294967296) >>> 0

  while (j3lo !== 0 || j3hi !== 0) {
    const j4lo = j3lo
    const j4hi = j3hi
    const j5 = (j4lo >>> 2) & 3

    let i = length
    while (i-- > 1) {
      const j7lo = lo[i - 1]
      const j7hi = hi[i - 1]
      const keyIndex = (i & 3) ^ j5
      const kLo = KEY_LO[keyIndex]
      const kHi = KEY_HI[keyIndex]

      // a = (j2 ^ j4) + (j7 ^ key)
      const a1lo = (j2lo ^ j4lo) >>> 0
      const a1hi = (j2hi ^ j4hi) >>> 0
      const a2lo = (j7lo ^ kLo) >>> 0
      const a2hi = (j7hi ^ kHi) >>> 0
      const aLo = (a1lo + a2lo) >>> 0
      const aHi = (a1hi + a2hi + (aLo < a1lo ? 1 : 0)) >>> 0

      // b = ((j7 >> 5) ^ (j2 << 2)) + ((j2 >> 3) ^ (j7 << 4))
      const j7r5lo = ((j7lo >>> 5) | (j7hi << 27)) >>> 0
      const j7r5hi = ((j7hi | 0) >> 5) >>> 0
      const j2l2lo = (j2lo << 2) >>> 0
      const j2l2hi = ((j2hi << 2) | (j2lo >>> 30)) >>> 0
      const u1lo = (j7r5lo ^ j2l2lo) >>> 0
      const u1hi = (j7r5hi ^ j2l2hi) >>> 0

      const j2r3lo = ((j2lo >>> 3) | (j2hi << 29)) >>> 0
      const j2r3hi = ((j2hi | 0) >> 3) >>> 0
      const j7l4lo = (j7lo << 4) >>> 0
      const j7l4hi = ((j7hi << 4) | (j7lo >>> 28)) >>> 0
      const u2lo = (j2r3lo ^ j7l4lo) >>> 0
      const u2hi = (j2r3hi ^ j7l4hi) >>> 0

      const bLo = (u1lo + u2lo) >>> 0
      const bHi = (u1hi + u2hi + (bLo < u1lo ? 1 : 0)) >>> 0

      const xLo = (aLo ^ bLo) >>> 0
      const xHi = (aHi ^ bHi) >>> 0

      // j2 = data[i] - (a ^ b)
      const oldLo = lo[i]
      const oldHi = hi[i]
      const newLo = (oldLo - xLo) >>> 0
      const newHi = (oldHi - xHi - (oldLo < xLo ? 1 : 0)) >>> 0
      j2lo = newLo
      j2hi = newHi
      lo[i] = newLo
      hi[i] = newHi
    }

    const j8lo = lo[length - 1]
    const j8hi = hi[length - 1]
    const kLo = KEY_LO[j5]
    const kHi = KEY_HI[j5]

    const a1lo = (kLo ^ j8lo) >>> 0
    const a1hi = (kHi ^ j8hi) >>> 0
    const a2lo = (j2lo ^ j4lo) >>> 0
    const a2hi = (j2hi ^ j4hi) >>> 0
    const aLo = (a1lo + a2lo) >>> 0
    const aHi = (a1hi + a2hi + (aLo < a1lo ? 1 : 0)) >>> 0

    const j8r5lo = ((j8lo >>> 5) | (j8hi << 27)) >>> 0
    const j8r5hi = ((j8hi | 0) >> 5) >>> 0
    const j2l2lo = (j2lo << 2) >>> 0
    const j2l2hi = ((j2hi << 2) | (j2lo >>> 30)) >>> 0
    const u1lo = (j8r5lo ^ j2l2lo) >>> 0
    const u1hi = (j8r5hi ^ j2l2hi) >>> 0

    const j2r3lo = ((j2lo >>> 3) | (j2hi << 29)) >>> 0
    const j2r3hi = ((j2hi | 0) >> 3) >>> 0
    const j8l4lo = (j8lo << 4) >>> 0
    const j8l4hi = ((j8hi << 4) | (j8lo >>> 28)) >>> 0
    const u2lo = (j2r3lo ^ j8l4lo) >>> 0
    const u2hi = (j2r3hi ^ j8l4hi) >>> 0

    const bLo = (u1lo + u2lo) >>> 0
    const bHi = (u1hi + u2hi + (bLo < u1lo ? 1 : 0)) >>> 0

    const xLo = (aLo ^ bLo) >>> 0
    const xHi = (aHi ^ bHi) >>> 0

    const oldLo = lo[0]
    const oldHi = hi[0]
    const newLo = (oldLo - xLo) >>> 0
    const newHi = (oldHi - xHi - (oldLo < xLo ? 1 : 0)) >>> 0
    j2lo = newLo
    j2hi = newHi
    lo[0] = newLo
    hi[0] = newHi

    // j3 = j4 - DELTA
    j3lo = (j4lo - DELTA_LO) >>> 0
    j3hi = (j4hi - (j4lo < DELTA_LO ? 1 : 0)) >>> 0
  }
}

const pairsToString = (lo, hi, length) => {
  const chars = []
  for (let i = 0; i < length; i++) {
    let l = lo[i]
    let h = hi[i]
    for (let k = 0; k < 4; k++) {
      chars.push(String.fromCharCode(l & 0xffff))
      l = ((l >>> 16) | (h << 16)) >>> 0
      h = h >>> 16
    }
  }
  return chars.join('')
}

export const decrypt = (data) => {
  if (data == null || data.length < MIN_LENGTH) return data
  const parsed = parseChunks(data)
  teaDecrypt(parsed.lo, parsed.hi, parsed.length)
  return pairsToString(parsed.lo, parsed.hi, parsed.length)
}

export { MAX, MIN }
