// Pure-JS crypto / codec tests. Run with:
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test windows/web/tests
// Verified against Node's built-in crypto so outputs match Android's
// CryptoModule / react-native-quick-md5 / react-native-quick-base64.

import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'

import {
  base64ToBytes,
  bytesToBase64,
  bytesToHex,
  hexToBytes,
  utf8Encode,
  utf8Decode,
  binaryStringToBytes,
  bytesToBinaryString,
} from '../bridge/codec.ts'
import { md5Hex, md5HexBytes } from '../shims/native/crypto/md5.ts'
import { sha1Hex, sha1Bytes } from '../shims/native/crypto/sha1.ts'
import { aesEncryptSync, aesDecryptSync } from '../shims/native/crypto/aes.ts'
import { rsaEncryptSync, rsaDecryptSync } from '../shims/native/crypto/rsa.ts'
import { createCryptoModule } from '../shims/native/crypto-module.ts'

const b64 = (buf) => Buffer.from(buf).toString('base64')

test('base64 codec matches Buffer for all lengths and round-trips', () => {
  for (let n = 0; n <= 70; n++) {
    const bytes = crypto.randomBytes(n)
    assert.equal(bytesToBase64(bytes), b64(bytes), 'encode length ' + n)
    assert.deepEqual(Buffer.from(base64ToBytes(b64(bytes))), bytes, 'decode length ' + n)
  }
  // URL-safe alphabet and missing padding are tolerated.
  assert.deepEqual(Buffer.from(base64ToBytes('-_8')), Buffer.from([0xfb, 0xff]))
  assert.deepEqual(Buffer.from(base64ToBytes('YQ')), Buffer.from('a'))
  assert.equal(bytesToBase64(new Uint8Array(0)), '')
  assert.throws(() => base64ToBytes('!!!!'))
})

test('UTF-8 / binary-string helpers match Buffer', () => {
  for (const s of ['', 'ascii', '中文测试', 'emoji 🎵🎶', 'mixed ünïcode 日本語']) {
    assert.deepEqual(Buffer.from(utf8Encode(s)), Buffer.from(s, 'utf8'))
    assert.equal(utf8Decode(new Uint8Array(Buffer.from(s, 'utf8'))), s)
  }
  const bytes = crypto.randomBytes(300)
  assert.deepEqual(Buffer.from(binaryStringToBytes(bytesToBinaryString(bytes))), bytes)
  assert.equal(bytesToHex(hexToBytes('00ff10ab')), '00ff10ab')
})

test('MD5 matches Node crypto (UTF-8 strings and raw bytes)', () => {
  for (const s of ['', 'abc', 'hello world', '中文测试🎵', 'a'.repeat(100000)]) {
    assert.equal(md5Hex(s), crypto.createHash('md5').update(s, 'utf8').digest('hex'))
  }
  const bytes = crypto.randomBytes(777)
  assert.equal(md5HexBytes(bytes), crypto.createHash('md5').update(bytes).digest('hex'))
})

test('SHA-1 matches Node crypto', () => {
  for (const s of ['', 'abc', '中文测试🎵', 'x'.repeat(5000)]) {
    assert.equal(sha1Hex(s), crypto.createHash('sha1').update(s, 'utf8').digest('hex'))
  }
  const bytes = crypto.randomBytes(513)
  assert.equal(bytesToHex(sha1Bytes(bytes)), crypto.createHash('sha1').update(bytes).digest('hex'))
})

test('AES-128-CBC PKCS7 matches Node (CryptoModule contract)', () => {
  const key = crypto.randomBytes(16)
  const iv = crypto.randomBytes(16)
  for (const pt of ['', 'hello', 'a longer plaintext spanning several AES blocks 0123456789', '中文🎵']) {
    const data = Buffer.from(pt, 'utf8')
    const cipher = crypto.createCipheriv('aes-128-cbc', key, iv)
    const expected = b64(Buffer.concat([cipher.update(data), cipher.final()]))
    const enc = aesEncryptSync(data.toString('base64'), key.toString('base64'), iv.toString('base64'), 'AES/CBC/PKCS7Padding')
    assert.equal(enc, expected)
    assert.equal(aesDecryptSync(enc, key.toString('base64'), iv.toString('base64'), 'AES/CBC/PKCS7Padding'), pt)
  }
})

test("AES mode 'AES' is ECB + PKCS7 (Android Cipher default) and NoPadding is raw ECB", () => {
  const key = crypto.randomBytes(16)
  for (const pt of ['hello', '{"a":1}', 'x'.repeat(32)]) {
    const data = Buffer.from(pt, 'utf8')
    const cipher = crypto.createCipheriv('aes-128-ecb', key, null)
    cipher.setAutoPadding(true)
    const expected = b64(Buffer.concat([cipher.update(data), cipher.final()]))
    const enc = aesEncryptSync(data.toString('base64'), key.toString('base64'), '', 'AES')
    assert.equal(enc, expected, 'mode AES pads like Android')
    assert.equal(aesDecryptSync(enc, key.toString('base64'), '', 'AES'), pt)
  }
  const raw = Buffer.from('0123456789abcdef')
  const cipher = crypto.createCipheriv('aes-128-ecb', key, null)
  cipher.setAutoPadding(false)
  const expectedRaw = b64(Buffer.concat([cipher.update(raw), cipher.final()]))
  const encRaw = aesEncryptSync(raw.toString('base64'), key.toString('base64'), '', 'AES/ECB/NoPadding')
  assert.equal(encRaw, expectedRaw)
  assert.equal(aesDecryptSync(encRaw, key.toString('base64'), '', 'AES/ECB/NoPadding'), '0123456789abcdef')
})

test('AES-192 / AES-256 CBC match Node', () => {
  const iv = crypto.randomBytes(16)
  for (const bits of [192, 256]) {
    const key = crypto.randomBytes(bits / 8)
    const data = Buffer.from('key size ' + bits)
    const cipher = crypto.createCipheriv(`aes-${bits}-cbc`, key, iv)
    const expected = b64(Buffer.concat([cipher.update(data), cipher.final()]))
    const enc = aesEncryptSync(data.toString('base64'), key.toString('base64'), iv.toString('base64'), 'AES/CBC/PKCS7Padding')
    assert.equal(enc, expected)
    assert.equal(aesDecryptSync(enc, key.toString('base64'), iv.toString('base64'), 'AES/CBC/PKCS7Padding'), 'key size ' + bits)
  }
})

test('AES failures return empty string (Java catches exceptions)', () => {
  assert.equal(aesEncryptSync('not-base64!!', 'AAAA', '', 'AES'), '')
  assert.equal(aesDecryptSync(b64(Buffer.alloc(7)), b64(crypto.randomBytes(16)), '', 'AES'), '')
  assert.equal(aesDecryptSync('', b64(crypto.randomBytes(16)), '', 'AES'), '')
})

test('NetEase weapi RSA raw encrypt matches Node for the production public key', () => {
  const nePub = 'MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDgtQn2JZ34ZC28NWYpAUd98iZ37BUrX/aKzmFbt7clFSs6sXqHauqKWqdtLkF2KexO40H1YTX8z2lSgBBOAxLsvaklV8k4cBFK9snQXE9/DDaFt6Rr7iVZMldczhC0JNgTz+SHXT6CBHuX3e9SdB1Ua44oncaTWz7OBGLbCiK45wIDAQAB'
  const pem = '-----BEGIN PUBLIC KEY-----\n' + nePub + '\n-----END PUBLIC KEY-----'
  const secretKey = 'abcdefghijklmnop'
  // wy/utils/crypto.js: rsaEncrypt(Buffer.from(secretKey).reverse(), publicKey)
  const padded = Buffer.concat([Buffer.alloc(128 - secretKey.length), Buffer.from(secretKey).reverse()])
  const expected = crypto.publicEncrypt({ key: pem, padding: crypto.constants.RSA_NO_PADDING }, padded)
  const got = rsaEncryptSync(padded.toString('base64'), nePub, 'RSA/ECB/NoPadding')
  assert.equal(got, expected.toString('base64'))
  assert.equal(Buffer.from(got, 'base64').length, 128)
  // Deterministic raw RSA: repeated calls agree.
  assert.equal(rsaEncryptSync(padded.toString('base64'), nePub, 'RSA/ECB/NoPadding'), got)
})

test('RSA OAEP-SHA1 and raw cross-interoperate with Node (1024 & 2048 bit)', () => {
  for (const bits of [1024, 2048]) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: bits,
      publicKeyEncoding: { type: 'spki', format: 'der' },
      privateKeyEncoding: { type: 'pkcs8', format: 'der' },
    })
    const pub = publicKey.toString('base64')
    const priv = privateKey.toString('base64')
    const pemPub = '-----BEGIN PUBLIC KEY-----\n' + pub + '\n-----END PUBLIC KEY-----'
    const pemPriv = '-----BEGIN PRIVATE KEY-----\n' + priv + '\n-----END PRIVATE KEY-----'
    const msg = Buffer.from('hello zygote 中文 🎵 ' + bits, 'utf8')
    const k = bits / 8

    // Node encrypts OAEP -> our pure-JS decrypt.
    const nodeCipher = crypto.publicEncrypt({ key: pemPub, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha1' }, msg)
    assert.equal(rsaDecryptSync(nodeCipher.toString('base64'), priv, 'RSA/ECB/OAEPWithSHA1AndMGF1Padding'), msg.toString('utf8'))

    // Our OAEP encrypt -> Node decrypts.
    const ourCipher = rsaEncryptSync(msg.toString('base64'), pub, 'RSA/ECB/OAEPWithSHA1AndMGF1Padding')
    const nodePlain = crypto.privateDecrypt({ key: pemPriv, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha1' }, Buffer.from(ourCipher, 'base64'))
    assert.deepEqual(nodePlain, msg)

    // Raw (NoPadding) both directions.
    const rawIn = Buffer.concat([Buffer.alloc(k - msg.length), msg])
    const expectedRaw = crypto.publicEncrypt({ key: pemPub, padding: crypto.constants.RSA_NO_PADDING }, rawIn)
    const ourRaw = rsaEncryptSync(rawIn.toString('base64'), pub, 'RSA/ECB/NoPadding')
    assert.equal(ourRaw, expectedRaw.toString('base64'))
    assert.equal(rsaDecryptSync(ourRaw, priv, 'RSA/ECB/NoPadding'), rawIn.toString('utf8'))

    // PKCS#1 private key is accepted too.
    const pkcs1 = crypto.createPrivateKey({ key: Buffer.from(privateKey), format: 'der', type: 'pkcs8' }).export({ type: 'pkcs1', format: 'der' })
    assert.equal(rsaDecryptSync(nodeCipher.toString('base64'), Buffer.from(pkcs1).toString('base64'), 'RSA/ECB/OAEPWithSHA1AndMGF1Padding'), msg.toString('utf8'))
  }
})

test('RSA failures return empty string', () => {
  assert.equal(rsaEncryptSync('AAAA', 'AAAA', 'RSA/ECB/NoPadding'), '')
  assert.equal(rsaDecryptSync('AAAA', 'AAAA', 'RSA/ECB/OAEPWithSHA1AndMGF1Padding'), '')
})

test('CryptoModule wrapper exposes sync + async Android API', async () => {
  const C = createCryptoModule()
  const key = b64(Buffer.from('0CoJUm6Qyw8W8jud'))
  const iv = b64(Buffer.from('0102030405060708'))
  const text = Buffer.from('{"hello":"world"}').toString('base64')
  const enc = C.aesEncryptSync(text, key, iv, 'AES/CBC/PKCS7Padding')
  assert.equal(await C.aesEncrypt(text, key, iv, 'AES/CBC/PKCS7Padding'), enc)
  assert.equal(C.aesDecryptSync(enc, key, iv, 'AES/CBC/PKCS7Padding'), '{"hello":"world"}')
  assert.equal(await C.aesDecrypt(enc, key, iv, 'AES/CBC/PKCS7Padding'), '{"hello":"world"}')

  assert.equal(await C.sha1('abc'), 'a9993e364706816aba3e25717850c26c9cd0d89d')
  assert.equal(await C.sha1('中文'), crypto.createHash('sha1').update('中文', 'utf8').digest('hex'))

  const nePub = 'MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDgtQn2JZ34ZC28NWYpAUd98iZ37BUrX/aKzmFbt7clFSs6sXqHauqKWqdtLkF2KexO40H1YTX8z2lSgBBOAxLsvaklV8k4cBFK9snQXE9/DDaFt6Rr7iVZMldczhC0JNgTz+SHXT6CBHuX3e9SdB1Ua44oncaTWz7OBGLbCiK45wIDAQAB'
  const padded = Buffer.concat([Buffer.alloc(128 - 16), Buffer.from('abcdefghijklmnop').reverse()])
  const expected = crypto.publicEncrypt({ key: '-----BEGIN PUBLIC KEY-----\n' + nePub + '\n-----END PUBLIC KEY-----', padding: crypto.constants.RSA_NO_PADDING }, padded).toString('base64')
  assert.equal(C.rsaEncryptSync(padded.toString('base64'), nePub, 'RSA/ECB/NoPadding'), expected)
  assert.equal(await C.rsaEncrypt(padded.toString('base64'), nePub, 'RSA/ECB/NoPadding'), expected)

  // generateRsaKey uses WebCrypto: works under Node (crypto.subtle exists) and
  // returns raw base64 SPKI/PKCS#8, as Android does.
  const pair = await C.generateRsaKey()
  const pubDer = Buffer.from(pair.publicKey, 'base64')
  const privDer = Buffer.from(pair.privateKey, 'base64')
  const msg = Buffer.from('generated key roundtrip')
  const ct = rsaEncryptSync(msg.toString('base64'), pair.publicKey, 'RSA/ECB/OAEPWithSHA1AndMGF1Padding')
  const pub = crypto.createPublicKey({ key: pubDer, format: 'der', type: 'spki' })
  const dec = crypto.privateDecrypt({ key: crypto.createPrivateKey({ key: privDer, format: 'der', type: 'pkcs8' }), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha1' }, Buffer.from(ct, 'base64'))
  assert.equal(pub.asymmetricKeyType, 'rsa')
  assert.deepEqual(dec, msg)
})
