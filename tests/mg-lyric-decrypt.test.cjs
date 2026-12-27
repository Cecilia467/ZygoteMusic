const test = require('node:test')
const assert = require('node:assert/strict')
const { loadTs } = require('./flows-a-helpers.cjs')

const { decrypt } = loadTs('src/utils/musicSdk/mg/utils/mrc.js', {})

// Independent BigInt reference of the original 64-bit TEA variant. Keeping it
// in the test (instead of trusting the optimized 32-bit implementation alone)
// proves the fast path is byte-for-byte equivalent.
const MASK = (1n << 64n) - 1n
const DELTA = 2654435769n
const KEYS = [
  '27303562373562475', '18014862372307051', '22799692160172081',
  '34058940340699235', '30962724186095721', '27303523720101991',
  '27303523720101998', '31244139033526382', '28992395054481524',
].map((value) => BigInt.asIntN(64, BigInt(value)))
const wrap = (value) => BigInt.asIntN(64, value)
const add = (a, b) => wrap(a + b)
const sub = (a, b) => wrap(a - b)
const xor = (a, b) => wrap(a ^ b)
const shr = (a, n) => a >> BigInt(n)
const shl = (a, n) => wrap(a << BigInt(n))

function referenceDecrypt(data) {
  const length = Math.floor(data.length / 16)
  const words = []
  for (let i = 0; i < length; i++) words.push(BigInt.asIntN(64, BigInt('0x' + data.substring(i * 16, i * 16 + 16))))
  let j2 = words[0]
  let j3 = wrap(BigInt(6 + Math.floor(52 / length)) * DELTA)
  while (j3 !== 0n) {
    const j4 = j3
    const j5 = BigInt.asIntN(64, 3n & shr(j4, 2))
    let j6 = length
    while (true) {
      j6--
      if (j6 > 0) {
        const j7 = words[j6 - 1]
        const idx = Number(BigInt.asIntN(64, BigInt(j6 & 3) ^ j5))
        const a = add(xor(j2, j4), xor(j7, KEYS[idx]))
        const b = add(xor(shr(j7, 5), shl(j2, 2)), xor(shr(j2, 3), shl(j7, 4)))
        j2 = sub(words[j6], xor(a, b))
        words[j6] = j2
      } else break
    }
    const j8 = words[length - 1]
    const a = add(xor(KEYS[Number(j5)], j8), xor(j2, j4))
    const b = add(xor(shr(j8, 5), shl(j2, 2)), xor(shr(j2, 3), shl(j8, 4)))
    j2 = sub(words[0], xor(a, b))
    words[0] = j2
    j3 = sub(j4, DELTA)
  }
  let out = ''
  for (const word of words) {
    let l = word
    for (let k = 0; k < 4; k++) {
      out += String.fromCharCode(Number(l & 0xffffn))
      l >>= 16n
    }
  }
  return out
}

function makePayload(words, seed = 1) {
  let state = seed >>> 0
  let hex = ''
  for (let i = 0; i < words * 16; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    hex += '0123456789abcdef'[(state >>> 24) & 0xf]
  }
  return hex
}

test('MG MRC decrypt matches the 64-bit reference for 2..64 word payloads', () => {
  for (const words of [2, 3, 5, 8, 16, 64]) {
    const payload = makePayload(words, words * 7919)
    assert.equal(decrypt(payload), referenceDecrypt(payload), `payload of ${words} 64-bit words`)
  }
})

test('MG MRC decrypt leaves short/invalid payloads untouched', () => {
  assert.equal(decrypt(null), null)
  assert.equal(decrypt(''), '')
  assert.equal(decrypt('abc'), 'abc')
  assert.equal(decrypt('0'.repeat(31)), '0'.repeat(31))
  assert.equal(decrypt('0'.repeat(32)).length, 8)
})

test('MG MRC decrypt of a 32 KB lyric stays fast on Node (regression: main-thread freeze)', () => {
  const payload = makePayload(2048, 42)
  const started = performance.now()
  const out = decrypt(payload)
  const elapsed = performance.now() - started
  assert.equal(out.length, 8192)
  assert.ok(elapsed < 150, `expected < 150ms, took ${elapsed.toFixed(1)}ms`)
})
