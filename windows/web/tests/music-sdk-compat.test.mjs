// Regression tests for the two cross-platform compatibility fixes made to the
// shared music SDK sources (used by Android as well as the Windows port):
//   - src/utils/musicSdk/mg/utils/mrc.js: BigInt-free signed 64-bit TEA decrypt
//   - src/utils/musicSdk/kw/util.js: objStr2JSON without regex lookbehind
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '../../..')

// --- Migu MRC: reference implementation using native BigInt (the original) ----
const referenceDecrypt = (() => {
  const DELTA = 2654435769n
  const MIN_LENGTH = 32
  const keyArr = [
    27303562373562475n, 18014862372307051n, 22799692160172081n,
    34058940340699235n, 30962724186095721n, 27303523720101991n,
    27303523720101998n, 31244139033526382n, 28992395054481524n,
  ]
  const MAX = 9223372036854775807n
  const MIN = -9223372036854775808n
  const toLong = (str) => {
    const num = typeof str === 'string' ? BigInt('0x' + str) : str
    if (num > MAX) return toLong(num - (1n << 64n))
    if (num < MIN) return toLong(num + (1n << 64n))
    return num
  }
  const longToBytes = (l) => {
    const result = Buffer.alloc(8)
    for (let i = 0; i < 8; i++) {
      result[i] = parseInt(l & 0xFFn)
      l >>= 8n
    }
    return result
  }
  const teaDecrypt = (data, key) => {
    const length = data.length
    const lengthBitint = BigInt(length)
    if (length >= 1) {
      let j2 = data[0]
      let j3 = toLong((6n + (52n / lengthBitint)) * DELTA)
      while (true) {
        const j4 = j3
        if (j4 == 0n) break
        const j5 = toLong(3n & toLong(j4 >> 2n))
        let j6 = lengthBitint
        while (true) {
          j6--
          if (j6 > 0n) {
            const j7 = data[(j6 - 1n)]
            const i = j6
            j2 = toLong(data[i] - (toLong(toLong(j2 ^ j4) + toLong(j7 ^ key[toLong(toLong(3n & j6) ^ j5)])) ^ toLong(toLong(toLong(j7 >> 5n) ^ toLong(j2 << 2n)) + toLong(toLong(j2 >> 3n) ^ toLong(j7 << 4n)))))
            data[i] = j2
          } else break
        }
        const j8 = data[lengthBitint - 1n]
        j2 = toLong(data[0n] - toLong(toLong(toLong(key[toLong(toLong(j6 & 3n) ^ j5)] ^ j8) + toLong(j2 ^ j4)) ^ toLong(toLong(toLong(j8 >> 5n) ^ toLong(j2 << 2n)) + toLong(toLong(j2 >> 3n) ^ toLong(j8 << 4n)))))
        data[0] = j2
        j3 = toLong(j4 - DELTA)
      }
    }
    return data
  }
  return (data) => {
    if (data == null || data.length < MIN_LENGTH) return data
    const length = Math.floor(data.length / 16)
    const jArr = Array(length)
    for (let i = 0; i < length; i++) jArr[i] = toLong(data.substring(i * 16, (i * 16) + 16))
    return teaDecrypt(jArr, keyArr).map(l => longToBytes(l).toString('utf16le')).join('')
  }
})()

test('Migu MRC decrypt (big-integer rewrite) matches the original BigInt implementation', async() => {
  const sourcePath = path.join(repoRoot, 'src/utils/musicSdk/mg/utils/mrc.js')
  const source = fs.readFileSync(sourcePath, 'utf8')
  assert.equal(/\b\d+n\b/.test(source), false, 'no BigInt literals remain in mrc.js')
  const bigIntUrl = pathToFileURL(path.join(repoRoot, 'node_modules/big-integer/BigInteger.js')).href
  const patched = source.replace("from 'big-integer'", `from '${bigIntUrl}'`)
  const tmp = path.join(os.tmpdir(), `zygote-mrc-${process.pid}-${Date.now()}.mjs`)
  fs.writeFileSync(tmp, patched)
  try {
    const { decrypt } = await import(pathToFileURL(tmp).href)
    let seed = 0x12345678
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      return seed
    }
    const lengths = [0, 15, 16, 31, 32, 33, 48, 63, 64, 80, 128, 256]
    for (let i = 0; i < 120; i++) {
      const len = lengths[i % lengths.length]
      let hex = ''
      for (let j = 0; j < len; j++) hex += '0123456789abcdef'[rand() % 16]
      assert.equal(decrypt(hex), referenceDecrypt(hex), `mismatch for len=${len} vector #${i}`)
      assert.equal(decrypt(hex), referenceDecrypt(hex))
    }
  } finally {
    fs.rmSync(tmp, { force: true })
  }
})

test('Kuwo objStr2JSON has no regex lookbehind and preserves single-quote conversion', () => {
  const sourcePath = path.join(repoRoot, 'src/utils/musicSdk/kw/util.js')
  const source = fs.readFileSync(sourcePath, 'utf8')
  const start = source.search(/^export const objStr2JSON = str => \{/m)
  const body = source.slice(start, source.indexOf('export const formatSinger'))
  assert.equal(body.includes('(?<'), false, 'no lookbehind in objStr2JSON')
  assert.equal(body.includes('(?<='), false, 'no positive lookbehind in objStr2JSON')
  // Extract the function and run it directly.
  const fnSource = body.replace(/^export const objStr2JSON = /, 'return ')
  // eslint-disable-next-line no-new-func
  const fn = new Function(fnSource)()
  const oldRegex = /('(?=(,\s*')))|('(?=:))|((?<=([:,]\s*))')|((?<={)')|('(?=}))/g
  const cases = [
    "{'a':'b','c':'d'}",
    "{'name':'A,B','singer':'C'}",
    "{'k':{'n':1,'m':'v'}}",
    "{'a': 'b', 'c': 'd'}",
    "{'title':'晴天','artist':'周杰伦'}",
  ]
  for (const input of cases) {
    const expected = JSON.parse(input.replace(oldRegex, '"'))
    assert.deepEqual(fn(input), expected, `mismatch for ${input}`)
  }
})
