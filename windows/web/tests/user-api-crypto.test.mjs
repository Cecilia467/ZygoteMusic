// Crypto vector tests for the LX sandbox's pure-JS primitives
// (windows/web/runtime/user-api/worker/crypto.cjs), cross-checked against
// Node's OpenSSL-backed crypto module. Also covers the exact Android
// __lx_native_call__* wrapper semantics (base64, URL-decoded MD5, AES mode
// strings, raw RSA NoPadding with X.509 SPKI keys).
import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const lib = require(fileURLToPath(new URL('../runtime/user-api/worker/crypto.cjs', import.meta.url)))

const hex = (bytes) => Buffer.from(bytes).toString('hex')
const rnd = (n) => crypto.randomBytes(n)

test('base64 encode/decode matches Node Buffer for all lengths', () => {
  for (const len of [0, 1, 2, 3, 4, 5, 6, 15, 16, 17, 31, 32, 33, 63, 64, 100]) {
    const bytes = rnd(len)
    assert.equal(lib.bytesToBase64(bytes), bytes.toString('base64'), `encode len ${len}`)
    assert.equal(hex(lib.base64ToBytes(bytes.toString('base64'))), bytes.toString('hex'), `decode len ${len}`)
  }
})

test('base64 decoder tolerates whitespace and missing padding like Android Base64.DEFAULT', () => {
  const bytes = rnd(11)
  const b64 = bytes.toString('base64')
  assert.equal(hex(lib.base64ToBytes('  ' + b64.slice(0, 4) + '\n' + b64.slice(4) + '\r\n')), bytes.toString('hex'))
  assert.equal(hex(lib.base64ToBytes(b64.replace(/=+$/, ''))), bytes.toString('hex'))
  assert.deepEqual(lib.base64ToBytes(''), [])
  assert.throws(() => lib.base64ToBytes('!!!!'))
  assert.throws(() => lib.base64ToBytes('A'))
})

test('UTF-8 encode/decode handles ASCII, CJK and astral characters', () => {
  for (const text of ['', 'hello', '你好，世界', '😀🎵 emoji', 'a\u0000b', 'äöüß']) {
    const bytes = lib.utf8Encode(text)
    assert.equal(hex(bytes), Buffer.from(text, 'utf8').toString('hex'), `encode ${JSON.stringify(text)}`)
    assert.equal(lib.utf8Decode(bytes), text, `decode ${JSON.stringify(text)}`)
  }
})

test('md5Hex matches Node crypto for strings, bytes and multi-block inputs', () => {
  for (const text of ['', 'a', 'abc', 'hello', '你好', '😀', 'The quick brown fox jumps over the lazy dog', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'x'.repeat(1000)]) {
    const want = crypto.createHash('md5').update(text, 'utf8').digest('hex')
    assert.equal(lib.md5Hex(lib.utf8Encode(text)), want, `md5Hex ${text.slice(0, 16)}`)
  }
  const bytes = rnd(333)
  assert.equal(lib.md5Hex(bytes), crypto.createHash('md5').update(bytes).digest('hex'))
})

test('str2md5 mirrors QuickJS utils_str2md5 (URLDecoder.decode then MD5 of UTF-8)', () => {
  // The preload calls nativeFuncs.utils_str2md5(encodeURIComponent(str)).
  for (const text of ['', 'hello', '你好', 'a b+c%20', '😀 emoji', 'The quick brown fox', 'x'.repeat(500)]) {
    const want = crypto.createHash('md5').update(text, 'utf8').digest('hex')
    assert.equal(lib.str2md5(encodeURIComponent(text)), want, `str2md5 ${text.slice(0, 16)}`)
  }
  // URLDecoder semantics: '+' is a space; %XX bytes are decoded before hashing.
  assert.equal(lib.str2md5('a+b'), crypto.createHash('md5').update('a b', 'utf8').digest('hex'))
  assert.equal(lib.str2md5('%E4%BD%A0%E5%A5%BD'), crypto.createHash('md5').update('你好', 'utf8').digest('hex'))
  // Malformed escapes throw (the sandbox wrapper turns that into "" like Android).
  assert.throws(() => lib.str2md5('bad%ZZ'))
})

test('str2b64 / b642buf mirror utils_str2b64 / utils_b642buf', () => {
  for (const text of ['', 'hello', '你好, LX!', '😀']) {
    assert.equal(lib.str2b64(text), Buffer.from(text, 'utf8').toString('base64'), `str2b64 ${text}`)
  }
  assert.equal(lib.b642buf(''), '[]')
  assert.equal(lib.b642buf('AQID/w=='), '[1,2,3,255]')
  const bytes = rnd(37)
  assert.deepEqual(Array.from(new Uint8Array(JSON.parse(lib.b642buf(bytes.toString('base64'))))), Array.from(bytes))
  assert.throws(() => lib.b642buf('***'))
})

test('AES-128-ECB NoPadding matches the FIPS-197 test vector', () => {
  const key = Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex')
  const pt = Buffer.from('00112233445566778899aabbccddeeff', 'hex')
  const ct = lib.aesEncryptBytes(pt, key, [], 'AES/ECB/NoPadding')
  assert.equal(hex(ct), '69c4e0d86a7b0430d8cdb78070b4c55a')
})

test('aes-128-cbc (PKCS7) matches Node createCipheriv for all block alignments', () => {
  for (const len of [0, 1, 7, 15, 16, 17, 31, 32, 33, 64, 100]) {
    const data = rnd(len)
    const key = rnd(16)
    const iv = rnd(16)
    const cipher = crypto.createCipheriv('aes-128-cbc', key, iv)
    const want = Buffer.concat([cipher.update(data), cipher.final()]).toString('base64')
    const got = lib.aesEncrypt(data.toString('base64'), key.toString('base64'), iv.toString('base64'), 'AES/CBC/PKCS7Padding')
    assert.equal(got, want, `cbc len ${len}`)
  }
})

test('aes-128-ecb via Android mode "AES" is ECB/PKCS5(PKCS7) and matches Node', () => {
  for (const len of [0, 1, 15, 16, 17, 47, 64, 100]) {
    const data = rnd(len)
    const key = rnd(16)
    const cipher = crypto.createCipheriv('aes-128-ecb', key, null)
    const want = Buffer.concat([cipher.update(data), cipher.final()]).toString('base64')
    // preload passes iv='' and mode 'AES' for aes-128-ecb (AES_MODE.ECB_128_NoPadding)
    assert.equal(lib.aesEncrypt(data.toString('base64'), key.toString('base64'), '', 'AES'), want, `ecb len ${len}`)
    assert.equal(lib.aesEncrypt(data.toString('base64'), key.toString('base64'), '', 'AES/ECB/PKCS7Padding'), want, `ecb pkcs7 len ${len}`)
  }
})

test('AES IV handling mirrors Android: short IVs are zero-padded, long IVs truncated to 16 bytes', () => {
  const data = rnd(29)
  const key = rnd(16)
  const shortIv = rnd(8)
  const paddedIv = Buffer.concat([shortIv, Buffer.alloc(8)])
  const c1 = crypto.createCipheriv('aes-128-cbc', key, paddedIv)
  const wantShort = Buffer.concat([c1.update(data), c1.final()]).toString('base64')
  assert.equal(lib.aesEncrypt(data.toString('base64'), key.toString('base64'), shortIv.toString('base64'), 'AES/CBC/PKCS7Padding'), wantShort)
  const longIv = rnd(24)
  const c2 = crypto.createCipheriv('aes-128-cbc', key, longIv.subarray(0, 16))
  const wantLong = Buffer.concat([c2.update(data), c2.final()]).toString('base64')
  assert.equal(lib.aesEncrypt(data.toString('base64'), key.toString('base64'), longIv.toString('base64'), 'AES/CBC/PKCS7Padding'), wantLong)
})

test('AES-192 and AES-256 keys are accepted like Java SecretKeySpec; bad keys/modes throw', () => {
  for (const [bits, algo] of [[192, 'aes-192-cbc'], [256, 'aes-256-cbc']]) {
    const data = rnd(37)
    const key = rnd(bits / 8)
    const iv = rnd(16)
    const cipher = crypto.createCipheriv(algo, key, iv)
    const want = Buffer.concat([cipher.update(data), cipher.final()]).toString('base64')
    assert.equal(lib.aesEncrypt(data.toString('base64'), key.toString('base64'), iv.toString('base64'), 'AES/CBC/PKCS7Padding'), want)
  }
  assert.throws(() => lib.aesEncrypt(rnd(8).toString('base64'), rnd(15).toString('base64'), rnd(16).toString('base64'), 'AES/CBC/PKCS7Padding'), /Invalid AES key length/)
  assert.throws(() => lib.aesEncrypt(rnd(8).toString('base64'), rnd(16).toString('base64'), rnd(16).toString('base64'), 'AES/CBC/NoPadding'), /Unsupported AES mode/)
  assert.throws(() => lib.aesEncrypt(rnd(8).toString('base64'), rnd(16).toString('base64'), '', 'AES/CBC/PKCS7Padding'), /requires an IV/)
  assert.throws(() => lib.aesEncryptBytes(rnd(7), rnd(16), [], 'AES/ECB/NoPadding'), /multiple of 16/)
})

test('raw RSA (RSA/ECB/NoPadding) with X.509 SPKI key matches OpenSSL for 1024 and 2048-bit keys', () => {
  for (const bits of [1024, 2048]) {
    const { publicKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: bits,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    })
    const derB64 = crypto.createPublicKey(publicKey).export({ type: 'spki', format: 'der' }).toString('base64')
    const k = bits / 8
    for (const len of [k, k - 1, 32, 1, 0]) {
      const raw = len === 0 ? Buffer.alloc(0) : rnd(len)
      const padded = Buffer.concat([Buffer.alloc(k - len), raw])
      let want
      try {
        want = crypto.publicEncrypt({ key: publicKey, padding: crypto.constants.RSA_NO_PADDING }, padded).toString('base64')
      } catch (err) {
        // OpenSSL rejects random k-byte inputs that are >= the modulus; the
        // remaining lengths (all < k) are always valid.
        if (len === k) continue
        throw err
      }
      const started = Date.now()
      const got = lib.rsaEncrypt(raw.toString('base64'), derB64, 'RSA/ECB/NoPadding')
      assert.equal(got, want, `rsa ${bits} len ${len}`)
      const elapsed = Date.now() - started
      assert.ok(elapsed < 5000, `rsa ${bits} took ${elapsed}ms`)
    }
    // PEM-ish key text with embedded newlines/whitespace is tolerated (Android trims + Base64.DEFAULT).
    const wrapped = derB64.replace(/(.{64})/g, '$1\n')
    const raw = rnd(16)
    const padded = Buffer.concat([Buffer.alloc(k - 16), raw])
    const want = crypto.publicEncrypt({ key: publicKey, padding: crypto.constants.RSA_NO_PADDING }, padded).toString('base64')
    assert.equal(lib.rsaEncrypt(raw.toString('base64'), wrapped, 'RSA/ECB/NoPadding'), want)
  }
})

test('RSA rejects oversized input, bad keys and unsupported padding (sandbox maps these to empty output)', () => {
  const { publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 1024,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  })
  const derB64 = crypto.createPublicKey(publicKey).export({ type: 'spki', format: 'der' }).toString('base64')
  assert.throws(() => lib.rsaEncrypt(rnd(129).toString('base64'), derB64, 'RSA/ECB/NoPadding'), /too long/)
  assert.throws(() => lib.rsaEncrypt(Buffer.from('x').toString('base64'), derB64, 'RSA/ECB/OAEPWithSHA1AndMGF1Padding'), /Unsupported RSA padding/)
  assert.throws(() => lib.rsaEncrypt(Buffer.from('x').toString('base64'), 'bm90LWEta2V5', 'RSA/ECB/NoPadding'))
  assert.throws(() => lib.rsaEncrypt(Buffer.from('x').toString('base64'), '', 'RSA/ECB/NoPadding'))
  // PKCS#8 private key DER must not be mistaken for a public key.
  const privDer = crypto.generateKeyPairSync('rsa', { modulusLength: 1024, privateKeyEncoding: { type: 'pkcs8', format: 'der' } }).privateKey
  assert.throws(() => lib.parseRsaPublicKey(privDer.toString('base64')))
})
