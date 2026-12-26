// RSA (raw / OAEP-SHA1) in pure JS with Montgomery modular exponentiation.
//
// Matches Android CryptoModule/RSA.java:
//   * rsaEncryptSync(textBase64, publicKeyBase64, padding) -> ciphertext base64
//     publicKeyBase64 is X.509 SubjectPublicKeyInfo (the app strips the PEM
//     armour before calling). padding is 'RSA/ECB/NoPadding' or
//     'RSA/ECB/OAEPWithSHA1AndMGF1Padding'.
//   * rsaDecryptSync(cipherBase64, privateKeyBase64, padding) -> plaintext string
//     privateKeyBase64 is PKCS#8 (also accepts PKCS#1). Returns UTF-8 text.
//   * failures return '' (Java catches every exception).
// No BigInt (EdgeHTML 15 has none) and no crypto.subtle (absent on EdgeHTML),
// so this works on Windows 10 Mobile 1703. generateRsaKeyPair uses WebCrypto
// when available (modern desktop/dev browsers); EdgeHTML rejects it, which is
// acceptable because the app never calls generateRsaKey outside commented
// crypto self-tests.

import { base64ToBytes, bytesToBase64, utf8Decode } from '../../../bridge/codec.ts'
import { sha1Bytes } from './sha1.ts'

// ---------------------------------------------------------------------------
// Fixed-base big unsigned integers: little-endian limbs of 16 bits.
// ---------------------------------------------------------------------------

type Limbs = number[]

const BASE = 65536
const MASK = 0xffff

function normalize(a: Limbs): Limbs {
  let len = a.length
  while (len > 1 && a[len - 1] === 0) len--
  if (len !== a.length) a.length = len
  return a
}

function fromBytesBE(bytes: Uint8Array | number[]): Limbs {
  const out: Limbs = []
  for (let i = bytes.length - 1; i >= 0; i -= 2) {
    if (i === 0) {
      // Odd-length input: the most significant byte stands alone.
      out.push(bytes[0] & 0xff)
    } else {
      // Big-endian bytes [high, low] -> limb = (high << 8) | low, where
      // bytes[i] is the low byte and bytes[i - 1] the high byte.
      const high = bytes[i - 1] & 0xff
      const low = bytes[i] & 0xff
      out.push((high << 8) | low)
    }
  }
  if (!out.length) out.push(0)
  return normalize(out)
}

function toBytesBE(a: Limbs, length: number): Uint8Array {
  const out = new Uint8Array(length)
  for (let j = 0; j < a.length; j++) {
    const limb = a[j]
    const high = (limb >>> 8) & 0xff
    const low = limb & 0xff
    // Big-endian output: the low byte of a limb sits at the higher index.
    const lowPos = length - 1 - j * 2
    const highPos = lowPos - 1
    if (lowPos < 0) {
      if (high !== 0 || low !== 0) throw new Error('Integer too large for ' + length + ' bytes')
      continue
    }
    out[lowPos] = low
    if (highPos >= 0) out[highPos] = high
    else if (high !== 0) throw new Error('Integer too large for ' + length + ' bytes')
  }
  return out
}

function cmp(a: Limbs, b: Limbs): number {
  if (a.length !== b.length) return a.length < b.length ? -1 : 1
  for (let i = a.length - 1; i >= 0; i--) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1
  }
  return 0
}

function add(a: Limbs, b: Limbs): Limbs {
  const len = Math.max(a.length, b.length)
  const out: Limbs = new Array(len + 1)
  let carry = 0
  for (let i = 0; i < len; i++) {
    const sum = (a[i] || 0) + (b[i] || 0) + carry
    out[i] = sum & MASK
    carry = sum >>> 16
  }
  out[len] = carry
  return normalize(out)
}

/** a - b, requires a >= b. */
function sub(a: Limbs, b: Limbs): Limbs {
  const out: Limbs = new Array(a.length)
  let borrow = 0
  for (let i = 0; i < a.length; i++) {
    let t = a[i] - (b[i] || 0) - borrow
    if (t < 0) { t += BASE; borrow = 1 } else { borrow = 0 }
    out[i] = t
  }
  return normalize(out)
}

/** Schoolbook multiply, result trimmed to at most `maxLen` limbs (2k+2 for Montgomery). */
function mul(a: Limbs, b: Limbs, maxLen: number): Limbs {
  const out: Limbs = new Array(maxLen)
  for (let i = 0; i < maxLen; i++) out[i] = 0
  for (let i = 0; i < a.length; i++) {
    const ai = a[i]
    if (ai === 0) continue
    let carry = 0
    let j = 0
    for (; j < b.length; j++) {
      const idx = i + j
      if (idx >= maxLen) break
      const cur = out[idx] + ai * b[j] + carry
      out[idx] = cur & MASK
      carry = Math.floor(cur / BASE)
    }
    let idx = i + j
    while (carry > 0 && idx < maxLen) {
      const cur = out[idx] + carry
      out[idx] = cur & MASK
      carry = Math.floor(cur / BASE)
      idx++
    }
    if (carry > 0) throw new Error('Big integer overflow')
  }
  return normalize(out)
}

interface MontCtx {
  n: Limbs
  k: number
  n0inv: number
  r2: Limbs
  one: Limbs // R mod n
}

const montCache: { [hex: string]: MontCtx } = {}

function limbsToHexKey(a: Limbs): string {
  let s = ''
  for (let i = a.length - 1; i >= 0; i--) {
    const h = a[i].toString(16)
    s += ('0000' + h).slice(-4)
  }
  return s
}

function createMont(nInput: Limbs): MontCtx {
  const n = normalize(nInput.slice())
  if ((n[0] & 1) === 0) throw new Error('RSA modulus must be odd')
  const key = limbsToHexKey(n)
  const cached = montCache[key]
  if (cached) return cached
  const k = n.length
  // n0inv = -n[0]^-1 mod 2^16 (Newton iteration)
  let inv = 1
  for (let i = 0; i < 5; i++) {
    const ax = (n[0] * inv) & MASK
    inv = (inv * ((2 - ax) & MASK)) & MASK
  }
  const n0inv = (BASE - inv) & MASK
  // R mod n and R^2 mod n by repeated modular doubling (no division needed).
  let r: Limbs = [1]
  for (let i = 0; i < k * 16; i++) {
    r = add(r, r)
    if (cmp(r, n) >= 0) r = sub(r, n)
  }
  let r2: Limbs = [1]
  for (let i = 0; i < k * 32; i++) {
    r2 = add(r2, r2)
    if (cmp(r2, n) >= 0) r2 = sub(r2, n)
  }
  const ctx: MontCtx = { n, k, n0inv, r2, one: r }
  montCache[key] = ctx
  return ctx
}

/** Montgomery multiplication: a*b*R^-1 mod n. Inputs must be < n. */
function montMul(a: Limbs, b: Limbs, ctx: MontCtx): Limbs {
  const k = ctx.k
  const n = ctx.n
  const n0inv = ctx.n0inv
  const tLen = 2 * k + 2
  const t: Limbs = new Array(tLen)
  for (let i = 0; i < tLen; i++) t[i] = 0
  // t = a * b. `a` may be up to 2k limbs (for REDC of a value < n*R), `b`
  // must be < n; the product must fit in tLen limbs.
  for (let i = 0; i < a.length; i++) {
    const ai = a[i]
    if (ai === 0) continue
    let carry = 0
    let j = 0
    for (; j < b.length; j++) {
      const idx = i + j
      if (idx >= tLen) break
      const cur = t[idx] + ai * b[j] + carry
      t[idx] = cur & MASK
      carry = Math.floor(cur / BASE)
    }
    let idx = i + j
    while (carry > 0 && idx < tLen) {
      const cur = t[idx] + carry
      t[idx] = cur & MASK
      carry = Math.floor(cur / BASE)
      idx++
    }
  }
  // Montgomery reduction
  for (let i = 0; i < k; i++) {
    const m = (t[i] * n0inv) & MASK
    if (m === 0) continue
    let carry = 0
    let j = 0
    for (; j < k; j++) {
      const idx = i + j
      const cur = t[idx] + m * n[j] + carry
      t[idx] = cur & MASK
      carry = Math.floor(cur / BASE)
    }
    let idx = i + k
    while (carry > 0 && idx < tLen) {
      const cur = t[idx] + carry
      t[idx] = cur & MASK
      carry = Math.floor(cur / BASE)
      idx++
    }
  }
  const result: Limbs = []
  for (let i = k; i < tLen; i++) result.push(t[i])
  normalize(result)
  if (cmp(result, n) >= 0) return sub(result, n)
  return result
}

/**
 * Montgomery reduction of an arbitrary value `a < n*R` (up to 2k limbs):
 * returns a*R^-1 mod n, in [0, n). Used to bring CRT bases (c < p*q) below p.
 */
function redc(a: Limbs, ctx: MontCtx): Limbs {
  const k = ctx.k
  const n = ctx.n
  const n0inv = ctx.n0inv
  const tLen = 2 * k + 2
  const t: Limbs = new Array(tLen)
  for (let i = 0; i < tLen; i++) t[i] = 0
  for (let i = 0; i < a.length && i < tLen; i++) t[i] = a[i]
  for (let i = 0; i < k; i++) {
    const m = (t[i] * n0inv) & MASK
    if (m === 0) continue
    let carry = 0
    let j = 0
    for (; j < k; j++) {
      const idx = i + j
      const cur = t[idx] + m * n[j] + carry
      t[idx] = cur & MASK
      carry = Math.floor(cur / BASE)
    }
    let idx = i + k
    while (carry > 0 && idx < tLen) {
      const cur = t[idx] + carry
      t[idx] = cur & MASK
      carry = Math.floor(cur / BASE)
      idx++
    }
  }
  const result: Limbs = []
  for (let i = k; i < tLen; i++) result.push(t[i])
  normalize(result)
  if (cmp(result, n) >= 0) return sub(result, n)
  return result
}

/** a mod n for a < n*R (covers all RSA CRT inputs and small bases). */
function reduceMod(a: Limbs, ctx: MontCtx): Limbs {
  if (cmp(a, ctx.n) < 0) return a
  // a mod n = REDC(a) * R mod n
  const u = redc(a, ctx)
  return montMul(u, ctx.r2, ctx)
}

/** base^exp mod n. `base` must be < n*R (RSA inputs and small bases satisfy this). */
function modPow(baseInput: Limbs, exp: Limbs, n: Limbs, ctx?: MontCtx): Limbs {
  const c = ctx || createMont(n)
  const base = reduceMod(baseInput, c)
  const aM = montMul(base, c.r2, c)
  let result = c.one.slice()
  for (let i = exp.length - 1; i >= 0; i--) {
    const word = exp[i]
    for (let bit = 15; bit >= 0; bit--) {
      result = montMul(result, result, c)
      if ((word >>> bit) & 1) result = montMul(result, aM, c)
    }
  }
  return montMul(result, [1], c)
}

// ---------------------------------------------------------------------------
// DER parsing (X.509 SPKI public keys, PKCS#8 / PKCS#1 private keys)
// ---------------------------------------------------------------------------

interface Tlv {
  tag: number
  start: number
  end: number
  next: number
}

function readTlv(bytes: Uint8Array, offset: number): Tlv {
  if (offset + 2 > bytes.length) throw new Error('DER: truncated')
  const tag = bytes[offset]
  let len = bytes[offset + 1]
  let pos = offset + 2
  if (len & 0x80) {
    const count = len & 0x7f
    if (count === 0 || count > 4 || pos + count > bytes.length) throw new Error('DER: bad length')
    len = 0
    for (let i = 0; i < count; i++) len = len * 256 + bytes[pos + i]
    pos += count
  }
  if (pos + len > bytes.length) throw new Error('DER: truncated value')
  return { tag, start: pos, end: pos + len, next: pos + len }
}

function readChildren(bytes: Uint8Array, parent: Tlv): Tlv[] {
  const out: Tlv[] = []
  let pos = parent.start
  while (pos < parent.end) {
    const child = readTlv(bytes, pos)
    out.push(child)
    pos = child.next
  }
  return out
}

function readInteger(bytes: Uint8Array, tlv: Tlv): Uint8Array {
  if (tlv.tag !== 0x02) throw new Error('DER: expected INTEGER')
  let start = tlv.start
  let end = tlv.end
  while (start < end - 1 && bytes[start] === 0) start++
  return bytes.subarray(start, end)
}

interface RsaPublicKey {
  n: Limbs
  e: Limbs
  k: number
}

interface RsaPrivateKey {
  n: Limbs
  e: Limbs
  d: Limbs
  p: Limbs
  q: Limbs
  dP: Limbs
  dQ: Limbs
  qInv: Limbs
  k: number
}

function parsePublicKey(der: Uint8Array): RsaPublicKey {
  const top = readTlv(der, 0)
  if (top.tag !== 0x30) throw new Error('RSA: public key is not a SEQUENCE')
  const children = readChildren(der, top)
  if (children.length < 2) throw new Error('RSA: invalid public key')
  const bitString = children[1]
  if (bitString.tag !== 0x03) throw new Error('RSA: expected BIT STRING')
  // Skip the "unused bits" byte, then parse RSAPublicKey SEQUENCE.
  const inner = readTlv(der, bitString.start + 1)
  if (inner.tag !== 0x30) throw new Error('RSA: invalid RSAPublicKey')
  const ints = readChildren(der, inner)
  if (ints.length < 2) throw new Error('RSA: invalid RSAPublicKey')
  const nBytes = readInteger(der, ints[0])
  const eBytes = readInteger(der, ints[1])
  return { n: fromBytesBE(nBytes), e: fromBytesBE(eBytes), k: nBytes.length }
}

function parsePrivateKey(der: Uint8Array): RsaPrivateKey {
  const top = readTlv(der, 0)
  if (top.tag !== 0x30) throw new Error('RSA: private key is not a SEQUENCE')
  const children = readChildren(der, top)
  let ints: Tlv[]
  if (children.length >= 9 && children[0].tag === 0x02 && children[1].tag === 0x02) {
    // PKCS#1 RSAPrivateKey
    ints = children
  } else {
    // PKCS#8 PrivateKeyInfo: version, AlgorithmIdentifier, OCTET STRING
    if (children.length < 3 || children[2].tag !== 0x04) throw new Error('RSA: invalid PKCS#8 key')
    const octet = children[2]
    const inner = readTlv(der, octet.start)
    if (inner.tag !== 0x30) throw new Error('RSA: invalid PKCS#8 payload')
    ints = readChildren(der, inner)
  }
  if (ints.length < 9) throw new Error('RSA: invalid private key')
  const nBytes = readInteger(der, ints[1])
  return {
    n: fromBytesBE(nBytes),
    e: fromBytesBE(readInteger(der, ints[2])),
    d: fromBytesBE(readInteger(der, ints[3])),
    p: fromBytesBE(readInteger(der, ints[4])),
    q: fromBytesBE(readInteger(der, ints[5])),
    dP: fromBytesBE(readInteger(der, ints[6])),
    dQ: fromBytesBE(readInteger(der, ints[7])),
    qInv: fromBytesBE(readInteger(der, ints[8])),
    k: nBytes.length,
  }
}

// ---------------------------------------------------------------------------
// Raw RSA + OAEP
// ---------------------------------------------------------------------------

function rsaRawPublic(input: Uint8Array, pub: RsaPublicKey): Uint8Array {
  if (input.length > pub.k) throw new Error('RSA: input too long')
  const m = fromBytesBE(input)
  if (cmp(m, pub.n) >= 0) throw new Error('RSA: message representative out of range')
  const c = modPow(m, pub.e, pub.n)
  return toBytesBE(c, pub.k)
}

function rsaRawPrivate(input: Uint8Array, key: RsaPrivateKey): Uint8Array {
  if (input.length > key.k) throw new Error('RSA: input too long')
  const c = fromBytesBE(input)
  if (cmp(c, key.n) >= 0) throw new Error('RSA: ciphertext representative out of range')
  // CRT: m1 = c^dP mod p, m2 = c^dQ mod q, h = qInv*(m1-m2) mod p, m = m2 + h*q
  const m1 = modPow(c, key.dP, key.p)
  const m2 = modPow(c, key.dQ, key.q)
  let diff: Limbs
  if (cmp(m1, m2) >= 0) diff = sub(m1, m2)
  else {
    const d = sub(m2, m1)
    diff = cmp(d, key.p) >= 0 ? sub(key.p, d) : sub(key.p, d)
  }
  // diff may be >= p only if m1-m2 negative and |diff| >= p (not possible since m1,m2 < p); reduce safely.
  while (cmp(diff, key.p) >= 0) diff = sub(diff, key.p)
  const ctxP = createMont(key.p)
  // Montgomery multiplication returns a*b*R^-1, so convert qInv into the
  // Montgomery domain first (qInv*R) to obtain qInv*diff mod p in normal form.
  const qInvMont = montMul(key.qInv, ctxP.r2, ctxP)
  const h = montMul(qInvMont, diff, ctxP)
  const hq = mul(h, key.q, key.k + 2)
  let m = add(m2, hq)
  if (cmp(m, key.n) >= 0) m = sub(m, key.n)
  return toBytesBE(m, key.k)
}

const SHA1_LEN = 20

function mgf1Sha1(seed: Uint8Array, length: number): Uint8Array {
  const out = new Uint8Array(length)
  let written = 0
  let counter = 0
  while (written < length) {
    const input = new Uint8Array(seed.length + 4)
    input.set(seed, 0)
    input[seed.length] = (counter >>> 24) & 0xff
    input[seed.length + 1] = (counter >>> 16) & 0xff
    input[seed.length + 2] = (counter >>> 8) & 0xff
    input[seed.length + 3] = counter & 0xff
    const digest = sha1Bytes(input)
    const take = Math.min(SHA1_LEN, length - written)
    out.set(digest.subarray(0, take), written)
    written += take
    counter++
  }
  return out
}

function oaepEncode(message: Uint8Array, k: number, seedOverride?: Uint8Array): Uint8Array {
  if (message.length > k - 2 * SHA1_LEN - 2) throw new Error('RSA: message too long for OAEP')
  const lHash = sha1Bytes(new Uint8Array(0))
  const dbLen = k - SHA1_LEN - 1
  const db = new Uint8Array(dbLen)
  db.set(lHash, 0)
  // PS is zero-filled; 0x01 separator at db[dbLen - message.length - 1]
  db[dbLen - message.length - 1] = 0x01
  db.set(message, dbLen - message.length)
  const seed = seedOverride || randomBytes(SHA1_LEN)
  const dbMask = mgf1Sha1(seed, dbLen)
  for (let i = 0; i < dbLen; i++) db[i] ^= dbMask[i]
  const seedMask = mgf1Sha1(db, SHA1_LEN)
  const maskedSeed = new Uint8Array(SHA1_LEN)
  for (let i = 0; i < SHA1_LEN; i++) maskedSeed[i] = seed[i] ^ seedMask[i]
  const em = new Uint8Array(k)
  em[0] = 0x00
  em.set(maskedSeed, 1)
  em.set(db, 1 + SHA1_LEN)
  return em
}

function oaepDecode(em: Uint8Array, k: number): Uint8Array {
  if (em.length !== k || k < 2 * SHA1_LEN + 2) throw new Error('RSA: invalid OAEP block')
  const lHash = sha1Bytes(new Uint8Array(0))
  const maskedSeed = em.subarray(1, 1 + SHA1_LEN)
  const maskedDB = em.subarray(1 + SHA1_LEN)
  const seedMask = mgf1Sha1(maskedDB, SHA1_LEN)
  const seed = new Uint8Array(SHA1_LEN)
  for (let i = 0; i < SHA1_LEN; i++) seed[i] = maskedSeed[i] ^ seedMask[i]
  const dbMask = mgf1Sha1(seed, k - SHA1_LEN - 1)
  const db = new Uint8Array(maskedDB.length)
  for (let i = 0; i < db.length; i++) db[i] = maskedDB[i] ^ dbMask[i]
  let valid = em[0] === 0x00 ? 1 : 0
  for (let i = 0; i < SHA1_LEN; i++) if (db[i] !== lHash[i]) valid = 0
  // Find 0x01 after the zero PS; all bytes before it must be 0.
  let index = -1
  for (let i = SHA1_LEN; i < db.length; i++) {
    if (db[i] === 0x01) { index = i; break }
    if (db[i] !== 0x00) { valid = 0; break }
  }
  if (!valid || index < 0) throw new Error('RSA: OAEP decoding error')
  return db.subarray(index + 1)
}

function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length)
  const g: any = typeof globalThis !== 'undefined' ? globalThis : {}
  const c = g.crypto || g.msCrypto
  if (c && typeof c.getRandomValues === 'function') {
    c.getRandomValues(out)
    return out
  }
  for (let i = 0; i < length; i++) out[i] = Math.floor(Math.random() * 256)
  return out
}

function isOaep(padding: string): boolean {
  return String(padding || '').toUpperCase().indexOf('OAEP') !== -1
}

function decodeBase64Loose(value: string): Uint8Array {
  return base64ToBytes(String(value == null ? '' : value).replace(/-----[^-]+-----/g, ''))
}

/** CryptoModule.rsaEncryptSync equivalent. Returns '' on error. */
export function rsaEncryptSync(textBase64: string, keyBase64: string, padding: string): string {
  try {
    const plain = base64ToBytes(String(textBase64 == null ? '' : textBase64))
    const der = decodeBase64Loose(keyBase64)
    const pub = parsePublicKey(der)
    let input: Uint8Array = plain
    if (isOaep(padding)) input = oaepEncode(plain, pub.k)
    const out = rsaRawPublic(input, pub)
    return bytesToBase64(out)
  } catch (err) {
    return ''
  }
}

/** CryptoModule.rsaDecryptSync equivalent. Returns UTF-8 plaintext; '' on error. */
export function rsaDecryptSync(textBase64: string, keyBase64: string, padding: string): string {
  try {
    const cipher = base64ToBytes(String(textBase64 == null ? '' : textBase64))
    const der = decodeBase64Loose(keyBase64)
    const key = parsePrivateKey(der)
    const raw = rsaRawPrivate(cipher, key)
    let plain: Uint8Array = raw
    if (isOaep(padding)) plain = oaepDecode(raw, key.k)
    return utf8Decode(plain)
  } catch (err) {
    return ''
  }
}

/**
 * Generate a 2048-bit RSA key pair (SPKI / PKCS#8 base64, no PEM armour),
 * matching CryptoModule.generateRsaKey. Requires WebCrypto (crypto.subtle),
 * which EdgeHTML 15 lacks; on such hosts this rejects. The app only calls it
 * from commented-out self-tests.
 */
export async function generateRsaKeyPair(): Promise<{ publicKey: string, privateKey: string }> {
  const g: any = typeof globalThis !== 'undefined' ? globalThis : {}
  const subtle = g.crypto && g.crypto.subtle
  if (!subtle || typeof subtle.generateKey !== 'function') {
    throw new Error('RSA key generation is not supported on this platform (crypto.subtle unavailable)')
  }
  const pair = await subtle.generateKey(
    { name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-1' },
    true,
    ['encrypt', 'decrypt'],
  )
  const spki = await subtle.exportKey('spki', pair.publicKey)
  const pkcs8 = await subtle.exportKey('pkcs8', pair.privateKey)
  return { publicKey: bytesToBase64(new Uint8Array(spki)), privateKey: bytesToBase64(new Uint8Array(pkcs8)) }
}

// Exported for tests.
export const __rsaTesting = {
  parsePublicKey,
  parsePrivateKey,
  rsaRawPublic,
  rsaRawPrivate,
  oaepEncode,
  oaepDecode,
  mgf1Sha1,
  fromBytesBE,
  toBytesBE,
  modPow,
  createMont,
  montMul,
  redc,
  reduceMod,
}
