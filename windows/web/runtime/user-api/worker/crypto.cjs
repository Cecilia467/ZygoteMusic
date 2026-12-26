/*
 * Pure-JavaScript crypto primitives for the LX user-script sandbox.
 *
 * This file is concatenated (as text) into the sandbox bootstrap by
 * ../assemble.mjs and is ALSO require()-able from Node for tests, hence the
 * small UMD wrapper. It must stay parseable on EdgeHTML 15: ES5 syntax only,
 * no BigInt, no optional chaining, no TextEncoder.
 *
 * It mirrors the Android implementation the user scripts were written against:
 *   - android/.../userApi/QuickJS.java  (native util functions)
 *   - android/.../crypto/AES.java       (AES/CBC/PKCS7Padding, and the "AES"
 *                                        provider default = AES/ECB/PKCS5Padding)
 *   - android/.../crypto/RSA.java       (X.509 SPKI key, RSA/ECB/NoPadding raw)
 *
 * All byte arrays are plain JS arrays of 0..255 (or Uint8Array, accepted by
 * helpers that call toBytes()).
 */
;(function (root, factory) {
  var api = factory()
  if (typeof module === 'object' && module && module.exports) module.exports = api
  else if (root) root.__LXCrypto = api
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict'

  // ---------------------------------------------------------------------------
  // UTF-8
  // ---------------------------------------------------------------------------
  function utf8Encode(str) {
    str = String(str)
    var out = []
    for (var i = 0; i < str.length; i++) {
      var code = str.charCodeAt(i)
      if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
        var next = str.charCodeAt(i + 1)
        if (next >= 0xdc00 && next <= 0xdfff) {
          code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00)
          i++
        }
      }
      if (code >= 0xd800 && code <= 0xdfff) code = 0xfffd // lone surrogate -> U+FFFD
      if (code < 0x80) out.push(code)
      else if (code < 0x800) {
        out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f))
      } else if (code < 0x10000) {
        out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f))
      } else {
        out.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f))
      }
    }
    return out
  }

  function utf8Decode(bytes) {
    var out = ''
    var i = 0
    var len = bytes.length
    while (i < len) {
      var c = bytes[i++]
      var cp
      if (c < 0x80) cp = c
      else if (c >= 0xc0 && c < 0xe0 && i < len) {
        cp = ((c & 0x1f) << 6) | (bytes[i++] & 0x3f)
      } else if (c >= 0xe0 && c < 0xf0 && i + 1 < len) {
        cp = ((c & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f)
      } else if (c >= 0xf0 && i + 2 < len) {
        cp = (((c & 0x07) << 18) | ((bytes[i++] & 0x3f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f)) - 0x10000
        out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff))
        continue
      } else cp = 0xfffd
      out += String.fromCharCode(cp)
    }
    return out
  }

  // ---------------------------------------------------------------------------
  // Base64 (standard alphabet, like Android Base64.NO_WRAP / Base64.DEFAULT)
  // ---------------------------------------------------------------------------
  var B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  var B64_LOOKUP = (function () {
    var table = []
    for (var i = 0; i < 128; i++) table[i] = -1
    for (var j = 0; j < B64_CHARS.length; j++) table[B64_CHARS.charCodeAt(j)] = j
    return table
  })()

  function bytesToBase64(input) {
    var bytes = toBytes(input)
    var out = ''
    var len = bytes.length
    var i = 0
    for (; i + 2 < len; i += 3) {
      var n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2]
      out += B64_CHARS.charAt((n >>> 18) & 63) + B64_CHARS.charAt((n >>> 12) & 63) + B64_CHARS.charAt((n >>> 6) & 63) + B64_CHARS.charAt(n & 63)
    }
    if (i < len) {
      var n2 = bytes[i] << 16
      if (i + 1 < len) n2 |= bytes[i + 1] << 8
      out += B64_CHARS.charAt((n2 >>> 18) & 63) + B64_CHARS.charAt((n2 >>> 12) & 63)
      out += (i + 1 < len) ? B64_CHARS.charAt((n2 >>> 6) & 63) + '=' : '=='
    }
    return out
  }

  function base64ToBytes(input) {
    var s = String(input == null ? '' : input).replace(/[\t\n\f\r ]+/g, '')
    if (s.length === 0) return []
    var clean = s.replace(/=+$/, '')
    if (clean.length % 4 === 1) throw new Error('Invalid base64 input')
    var out = []
    var buffer = 0
    var bits = 0
    for (var i = 0; i < clean.length; i++) {
      var code = clean.charCodeAt(i)
      var v = code < 128 ? B64_LOOKUP[code] : -1
      if (v < 0) throw new Error('Invalid base64 character')
      buffer = (buffer << 6) | v
      bits += 6
      if (bits >= 8) {
        bits -= 8
        out.push((buffer >> bits) & 0xff)
      }
    }
    return out
  }

  // ---------------------------------------------------------------------------
  // MD5 (RFC 1321) over a byte array -> lowercase hex
  // ---------------------------------------------------------------------------
  var MD5_S = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ]
  var MD5_K = (function () {
    var k = []
    for (var i = 0; i < 64; i++) k[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0
    return k
  })()

  function rotl32(x, c) {
    return ((x << c) | (x >>> (32 - c))) >>> 0
  }

  function md5Hex(input) {
    var bytes = toBytes(input)
    var msg = []
    for (var b = 0; b < bytes.length; b++) msg.push(bytes[b])
    var origLen = msg.length
    msg.push(0x80)
    while (msg.length % 64 !== 56) msg.push(0)
    var bitLen = origLen * 8
    var lo = bitLen >>> 0
    var hi = Math.floor(bitLen / 4294967296) >>> 0
    msg.push(lo & 255, (lo >>> 8) & 255, (lo >>> 16) & 255, (lo >>> 24) & 255, hi & 255, (hi >>> 8) & 255, (hi >>> 16) & 255, (hi >>> 24) & 255)
    var a0 = 0x67452301
    var b0 = 0xefcdab89
    var c0 = 0x98badcfe
    var d0 = 0x10325476
    var M = new Array(16)
    for (var off = 0; off < msg.length; off += 64) {
      for (var j = 0; j < 16; j++) {
        M[j] = (msg[off + 4 * j] | (msg[off + 4 * j + 1] << 8) | (msg[off + 4 * j + 2] << 16) | (msg[off + 4 * j + 3] << 24)) >>> 0
      }
      var A = a0
      var B = b0
      var C = c0
      var D = d0
      for (var k = 0; k < 64; k++) {
        var F, g
        if (k < 16) {
          F = (B & C) | (~B & D)
          g = k
        } else if (k < 32) {
          F = (D & B) | (~D & C)
          g = (5 * k + 1) % 16
        } else if (k < 48) {
          F = B ^ C ^ D
          g = (3 * k + 5) % 16
        } else {
          F = C ^ (B | ~D)
          g = (7 * k) % 16
        }
        F = (F + A + MD5_K[k] + M[g]) >>> 0
        A = D
        D = C
        C = B
        B = (B + rotl32(F, MD5_S[k])) >>> 0
      }
      a0 = (a0 + A) >>> 0
      b0 = (b0 + B) >>> 0
      c0 = (c0 + C) >>> 0
      d0 = (d0 + D) >>> 0
    }
    return wordToHexLE(a0) + wordToHexLE(b0) + wordToHexLE(c0) + wordToHexLE(d0)
  }

  function wordToHexLE(w) {
    var out = ''
    for (var i = 0; i < 4; i++) {
      var byte = (w >>> (8 * i)) & 0xff
      out += (byte < 16 ? '0' : '') + byte.toString(16)
    }
    return out
  }

  // ---------------------------------------------------------------------------
  // java.net.URLDecoder.decode(str, "UTF-8") semantics, returned as bytes.
  // The preload calls utils_str2md5(encodeURIComponent(str)); Android decodes
  // that and hashes the UTF-8 bytes, so for valid input this equals the UTF-8
  // bytes of the original string.
  // ---------------------------------------------------------------------------
  function urlDecodeBytes(input) {
    var str = String(input == null ? '' : input)
    var out = []
    for (var i = 0; i < str.length; i++) {
      var ch = str.charAt(i)
      if (ch === '+') {
        out.push(0x20)
        continue
      }
      if (ch === '%') {
        var hex = str.substr(i + 1, 2)
        if (!/^[0-9a-fA-F]{2}$/.test(hex)) throw new Error('URLDecoder: Illegal hex characters in escape (%) pattern')
        out.push(parseInt(hex, 16))
        i += 2
        continue
      }
      var code = str.charCodeAt(i)
      if (code < 0x80) {
        out.push(code)
        continue
      }
      var cp = code
      if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
        var next = str.charCodeAt(i + 1)
        if (next >= 0xdc00 && next <= 0xdfff) {
          cp = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00)
          i++
        }
      }
      if (cp >= 0xd800 && cp <= 0xdfff) cp = 0xfffd
      if (cp < 0x800) {
        out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f))
      } else if (cp < 0x10000) {
        out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f))
      } else {
        out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f))
      }
    }
    return out
  }

  // ---------------------------------------------------------------------------
  // AES-128/192/256 encryption, ECB + CBC, PKCS#7 padding (and ECB NoPadding).
  // ---------------------------------------------------------------------------
  var AES_SBOX = [
    0x63, 0x7c, 0x77, 0x7b, 0xf2, 0x6b, 0x6f, 0xc5, 0x30, 0x01, 0x67, 0x2b, 0xfe, 0xd7, 0xab, 0x76,
    0xca, 0x82, 0xc9, 0x7d, 0xfa, 0x59, 0x47, 0xf0, 0xad, 0xd4, 0xa2, 0xaf, 0x9c, 0xa4, 0x72, 0xc0,
    0xb7, 0xfd, 0x93, 0x26, 0x36, 0x3f, 0xf7, 0xcc, 0x34, 0xa5, 0xe5, 0xf1, 0x71, 0xd8, 0x31, 0x15,
    0x04, 0xc7, 0x23, 0xc3, 0x18, 0x96, 0x05, 0x9a, 0x07, 0x12, 0x80, 0xe2, 0xeb, 0x27, 0xb2, 0x75,
    0x09, 0x83, 0x2c, 0x1a, 0x1b, 0x6e, 0x5a, 0xa0, 0x52, 0x3b, 0xd6, 0xb3, 0x29, 0xe3, 0x2f, 0x84,
    0x53, 0xd1, 0x00, 0xed, 0x20, 0xfc, 0xb1, 0x5b, 0x6a, 0xcb, 0xbe, 0x39, 0x4a, 0x4c, 0x58, 0xcf,
    0xd0, 0xef, 0xaa, 0xfb, 0x43, 0x4d, 0x33, 0x85, 0x45, 0xf9, 0x02, 0x7f, 0x50, 0x3c, 0x9f, 0xa8,
    0x51, 0xa3, 0x40, 0x8f, 0x92, 0x9d, 0x38, 0xf5, 0xbc, 0xb6, 0xda, 0x21, 0x10, 0xff, 0xf3, 0xd2,
    0xcd, 0x0c, 0x13, 0xec, 0x5f, 0x97, 0x44, 0x17, 0xc4, 0xa7, 0x7e, 0x3d, 0x64, 0x5d, 0x19, 0x73,
    0x60, 0x81, 0x4f, 0xdc, 0x22, 0x2a, 0x90, 0x88, 0x46, 0xee, 0xb8, 0x14, 0xde, 0x5e, 0x0b, 0xdb,
    0xe0, 0x32, 0x3a, 0x0a, 0x49, 0x06, 0x24, 0x5c, 0xc2, 0xd3, 0xac, 0x62, 0x91, 0x95, 0xe4, 0x79,
    0xe7, 0xc8, 0x37, 0x6d, 0x8d, 0xd5, 0x4e, 0xa9, 0x6c, 0x56, 0xf4, 0xea, 0x65, 0x7a, 0xae, 0x08,
    0xba, 0x78, 0x25, 0x2e, 0x1c, 0xa6, 0xb4, 0xc6, 0xe8, 0xdd, 0x74, 0x1f, 0x4b, 0xbd, 0x8b, 0x8a,
    0x70, 0x3e, 0xb5, 0x66, 0x48, 0x03, 0xf6, 0x0e, 0x61, 0x35, 0x57, 0xb9, 0x86, 0xc1, 0x1d, 0x9e,
    0xe1, 0xf8, 0x98, 0x11, 0x69, 0xd9, 0x8e, 0x94, 0x9b, 0x1e, 0x87, 0xe9, 0xce, 0x55, 0x28, 0xdf,
    0x8c, 0xa1, 0x89, 0x0d, 0xbf, 0xe6, 0x42, 0x68, 0x41, 0x99, 0x2d, 0x0f, 0xb0, 0x54, 0xbb, 0x16,
  ]
  var AES_RCON = [0x00, 0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36]

  function aesKeyExpansion(key) {
    var Nk = key.length / 4
    var Nr = Nk + 6
    var w = new Array(4 * (Nr + 1))
    for (var i = 0; i < Nk; i++) w[i] = [key[4 * i], key[4 * i + 1], key[4 * i + 2], key[4 * i + 3]]
    for (var i2 = Nk; i2 < 4 * (Nr + 1); i2++) {
      var temp = w[i2 - 1].slice()
      if (i2 % Nk === 0) {
        temp = [AES_SBOX[temp[1]] ^ AES_RCON[i2 / Nk], AES_SBOX[temp[2]], AES_SBOX[temp[3]], AES_SBOX[temp[0]]]
      } else if (Nk > 6 && i2 % Nk === 4) {
        temp = [AES_SBOX[temp[0]], AES_SBOX[temp[1]], AES_SBOX[temp[2]], AES_SBOX[temp[3]]]
      }
      w[i2] = [w[i2 - Nk][0] ^ temp[0], w[i2 - Nk][1] ^ temp[1], w[i2 - Nk][2] ^ temp[2], w[i2 - Nk][3] ^ temp[3]]
    }
    return { w: w, Nr: Nr }
  }

  function aesAddRoundKey(s, rk, round) {
    for (var c = 0; c < 4; c++) {
      var w = rk[4 * round + c]
      s[4 * c] ^= w[0]
      s[4 * c + 1] ^= w[1]
      s[4 * c + 2] ^= w[2]
      s[4 * c + 3] ^= w[3]
    }
  }

  function aesSubBytes(s) {
    for (var i = 0; i < 16; i++) s[i] = AES_SBOX[s[i]]
  }

  function aesShiftRows(s) {
    var t = s.slice()
    for (var r = 0; r < 4; r++) {
      for (var c = 0; c < 4; c++) s[4 * c + r] = t[4 * ((c + r) % 4) + r]
    }
  }

  function aesXtime(a) {
    return ((a << 1) ^ ((a & 0x80) ? 0x1b : 0)) & 0xff
  }

  function aesMixColumns(s) {
    for (var c = 0; c < 4; c++) {
      var i = 4 * c
      var a0 = s[i]
      var a1 = s[i + 1]
      var a2 = s[i + 2]
      var a3 = s[i + 3]
      var x0 = aesXtime(a0)
      var x1 = aesXtime(a1)
      var x2 = aesXtime(a2)
      var x3 = aesXtime(a3)
      s[i] = x0 ^ x1 ^ a1 ^ a2 ^ a3
      s[i + 1] = a0 ^ x1 ^ x2 ^ a2 ^ a3
      s[i + 2] = a0 ^ a1 ^ x2 ^ x3 ^ a3
      s[i + 3] = x0 ^ a0 ^ a1 ^ a2 ^ x3
    }
  }

  function aesEncryptBlock(input, rk, Nr) {
    var s = input.slice()
    aesAddRoundKey(s, rk, 0)
    for (var round = 1; round < Nr; round++) {
      aesSubBytes(s)
      aesShiftRows(s)
      aesMixColumns(s)
      aesAddRoundKey(s, rk, round)
    }
    aesSubBytes(s)
    aesShiftRows(s)
    aesAddRoundKey(s, rk, Nr)
    return s
  }

  function pkcs7Pad(bytes) {
    var pad = 16 - (bytes.length % 16)
    var out = bytes.slice()
    for (var i = 0; i < pad; i++) out.push(pad)
    return out
  }

  /*
   * mode follows the Android Cipher names the preload passes:
   *   'AES'                         -> AES/ECB/PKCS5Padding (provider default)
   *   'AES/CBC/PKCS7Padding'        -> CBC + PKCS#7
   *   'AES/ECB/PKCS7Padding'        -> ECB + PKCS#7
   *   'AES/ECB/NoPadding'           -> ECB, input must be block aligned
   * Returns ciphertext bytes. Throws on invalid key/mode.
   */
  function aesEncryptBytes(data, key, iv, mode) {
    var keyBytes = toBytes(key)
    if (keyBytes.length !== 16 && keyBytes.length !== 24 && keyBytes.length !== 32) throw new Error('Invalid AES key length: ' + keyBytes.length)
    var dataBytes = toBytes(data)
    var m = String(mode == null ? '' : mode).toUpperCase()
    var isCbc = false
    var noPad = false
    if (m === 'AES') {
      isCbc = false
    } else if (m === 'AES/CBC/PKCS7PADDING' || m === 'AES/CBC/PKCS5PADDING') {
      isCbc = true
    } else if (m === 'AES/ECB/PKCS7PADDING' || m === 'AES/ECB/PKCS5PADDING') {
      isCbc = false
    } else if (m === 'AES/ECB/NOPADDING') {
      isCbc = false
      noPad = true
    } else {
      throw new Error('Unsupported AES mode: ' + mode)
    }
    var blocks
    if (noPad) {
      if (dataBytes.length % 16 !== 0) throw new Error('AES/ECB/NoPadding input length must be a multiple of 16')
      blocks = dataBytes.slice()
    } else {
      blocks = pkcs7Pad(dataBytes)
    }
    var rk = aesKeyExpansion(keyBytes)
    var prev = null
    if (isCbc) {
      var ivBytes = toBytes(iv)
      prev = new Array(16)
      // Android copies min(iv.length, 16) into a zero-filled 16-byte buffer.
      for (var z = 0; z < 16; z++) prev[z] = z < ivBytes.length ? ivBytes[z] : 0
    }
    var out = new Array(blocks.length)
    for (var off = 0; off < blocks.length; off += 16) {
      var block = blocks.slice(off, off + 16)
      if (isCbc) {
        for (var j = 0; j < 16; j++) block[j] ^= prev[j]
      }
      var enc = aesEncryptBlock(block, rk.w, rk.Nr)
      if (isCbc) prev = enc
      for (var k = 0; k < 16; k++) out[off + k] = enc[k]
    }
    return out
  }

  // ---------------------------------------------------------------------------
  // Big unsigned integers for raw RSA: little-endian limbs of 26 bits in
  // doubles (products stay exact: 26+26 = 52 < 53 bits). No BigInt needed.
  // ---------------------------------------------------------------------------
  var BN_BASE = 67108864 // 2^26
  var BN_MASK = 67108863 // 2^26 - 1

  function bnNormalize(a) {
    var n = a.length
    while (n > 0 && a[n - 1] === 0) n--
    a.length = n
    return a
  }

  function bnBitLength(a) {
    if (!a.length) return 0
    return 26 * (a.length - 1) + (32 - Math.clz32(a[a.length - 1]))
  }

  function bnGetBits(a, offset, count) {
    var li = Math.floor(offset / 26)
    var off = offset % 26
    var v = (a[li] || 0) >>> off
    if (off + count > 26) {
      var extra = off + count - 26
      v |= ((a[li + 1] || 0) & ((1 << extra) - 1)) << (26 - off)
    }
    return v & ((1 << count) - 1)
  }

  function bnFromBytesBE(bytes) {
    var limbs = []
    for (var i = 0; i < bytes.length; i++) {
      var carry = bytes[i]
      for (var j = 0; j < limbs.length; j++) {
        var cur = limbs[j] * 256 + carry
        limbs[j] = cur & BN_MASK
        carry = Math.floor(cur / BN_BASE)
      }
      while (carry > 0) {
        limbs.push(carry & BN_MASK)
        carry = Math.floor(carry / BN_BASE)
      }
    }
    return bnNormalize(limbs)
  }

  function bnToBytesBE(a, len) {
    if (bnBitLength(a) > len * 8) throw new Error('Integer does not fit in ' + len + ' bytes')
    var out = new Array(len)
    for (var i = 0; i < len; i++) out[i] = bnGetBits(a, 8 * (len - 1 - i), 8)
    return out
  }

  function bnCmp(a, b) {
    if (a.length !== b.length) return a.length > b.length ? 1 : -1
    for (var i = a.length - 1; i >= 0; i--) {
      if (a[i] !== b[i]) return a[i] > b[i] ? 1 : -1
    }
    return 0
  }

  function bnSub(a, b) {
    var out = new Array(a.length)
    var borrow = 0
    for (var i = 0; i < a.length; i++) {
      var cur = a[i] - (b[i] || 0) - borrow
      if (cur < 0) {
        cur += BN_BASE
        borrow = 1
      } else borrow = 0
      out[i] = cur
    }
    return bnNormalize(out)
  }

  function bnMul(a, b) {
    if (!a.length || !b.length) return []
    var res = new Array(a.length + b.length + 1)
    for (var z = 0; z < res.length; z++) res[z] = 0
    for (var i = 0; i < a.length; i++) {
      var ai = a[i]
      if (ai === 0) continue
      var carry = 0
      for (var j = 0; j < b.length; j++) {
        var cur = res[i + j] + ai * b[j] + carry
        res[i + j] = cur & BN_MASK
        carry = Math.floor(cur / BN_BASE)
      }
      var k = i + b.length
      while (carry > 0) {
        var s = res[k] + carry
        res[k] = s & BN_MASK
        carry = Math.floor(s / BN_BASE)
        k++
      }
    }
    return bnNormalize(res)
  }

  // rem <- (rem * 2 + bit) mod mod, where 0 <= rem < mod.
  function bnModDouble(rem, bit, mod) {
    var out = new Array(rem.length + 1)
    var carry = bit
    for (var i = 0; i < rem.length; i++) {
      var cur = (rem[i] << 1) | carry
      out[i] = cur & BN_MASK
      carry = (cur >>> 26) & 1
    }
    out[rem.length] = carry
    bnNormalize(out)
    if (bnCmp(out, mod) >= 0) out = bnSub(out, mod)
    return out
  }

  function bnMod(a, mod) {
    var rem = []
    for (var p = bnBitLength(a) - 1; p >= 0; p--) rem = bnModDouble(rem, bnGetBits(a, p, 1), mod)
    return rem
  }

  function bnModMul(a, b, mod) {
    var product = bnMul(a, b)
    var rem = []
    for (var i = product.length - 1; i >= 0; i--) {
      var limb = product[i]
      for (var bit = 25; bit >= 0; bit--) rem = bnModDouble(rem, (limb >>> bit) & 1, mod)
    }
    return rem
  }

  function bnModPow(base, exp, mod) {
    if (!mod.length) throw new Error('RSA modulus is zero')
    if (bnCmp(mod, [1]) === 0) return []
    var b = bnMod(base, mod)
    var result = [1]
    var top = bnBitLength(exp) - 1
    for (var p = top; p >= 0; p--) {
      result = bnModMul(result, result, mod)
      if (bnGetBits(exp, p, 1)) result = bnModMul(result, b, mod)
    }
    return result
  }

  // ---------------------------------------------------------------------------
  // DER / X.509 SubjectPublicKeyInfo RSA public key parsing
  // ---------------------------------------------------------------------------
  var RSA_OID = [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01]

  function derRead(der, pos) {
    if (pos + 2 > der.length) throw new Error('Invalid DER: truncated')
    var tag = der[pos]
    var b = der[pos + 1]
    var len
    var off
    if (b < 0x80) {
      len = b
      off = pos + 2
    } else {
      var n = b & 0x7f
      if (n === 0 || n > 4 || pos + 2 + n > der.length) throw new Error('Invalid DER: bad length')
      len = 0
      for (var i = 0; i < n; i++) len = len * 256 + der[pos + 2 + i]
      off = pos + 2 + n
    }
    if (off + len > der.length) throw new Error('Invalid DER: truncated value')
    return { tag: tag, start: off, end: off + len, next: off + len }
  }

  function stripLeadingZeros(bytes) {
    var i = 0
    while (i < bytes.length - 1 && bytes[i] === 0) i++
    return bytes.slice(i)
  }

  function parseRsaPublicKey(publicKeyBase64) {
    var der = base64ToBytes(publicKeyBase64)
    var outer = derRead(der, 0)
    if (outer.tag !== 0x30 || outer.next !== der.length) throw new Error('Invalid RSA public key: not a DER SEQUENCE')
    var alg = derRead(der, outer.start)
    if (alg.tag !== 0x30) throw new Error('Invalid RSA public key: missing algorithm identifier')
    var oid = derRead(der, alg.start)
    if (oid.tag !== 0x06 || oid.end - oid.start !== RSA_OID.length) throw new Error('Invalid RSA public key: unsupported algorithm')
    for (var i = 0; i < RSA_OID.length; i++) {
      if (der[oid.start + i] !== RSA_OID[i]) throw new Error('Invalid RSA public key: not rsaEncryption')
    }
    var bitStr = derRead(der, alg.next)
    if (bitStr.tag !== 0x03 || bitStr.end - bitStr.start < 2 || der[bitStr.start] !== 0) throw new Error('Invalid RSA public key: bad BIT STRING')
    var seq = derRead(der, bitStr.start + 1)
    if (seq.tag !== 0x30 || seq.next !== bitStr.end) throw new Error('Invalid RSA public key: bad RSAPublicKey')
    var nInt = derRead(der, seq.start)
    if (nInt.tag !== 0x02) throw new Error('Invalid RSA public key: missing modulus')
    var eInt = derRead(der, nInt.next)
    if (eInt.tag !== 0x02 || eInt.next !== seq.end) throw new Error('Invalid RSA public key: missing exponent')
    var n = bnFromBytesBE(stripLeadingZeros(der.slice(nInt.start, nInt.end)))
    var e = bnFromBytesBE(stripLeadingZeros(der.slice(eInt.start, eInt.end)))
    if (!n.length || !e.length) throw new Error('Invalid RSA public key: empty modulus or exponent')
    return { n: n, e: e }
  }

  // ---------------------------------------------------------------------------
  // High level helpers mirroring the __lx_native_call__* functions in QuickJS
  // ---------------------------------------------------------------------------
  function toBytes(input) {
    if (input == null) return []
    if (typeof input === 'string') return utf8Encode(input)
    var out = []
    for (var i = 0; i < input.length; i++) out.push(input[i] & 0xff)
    return out
  }

  // __lx_native_call__utils_str2b64: Base64.encode(str.getBytes(UTF_8), NO_WRAP)
  function str2b64(str) {
    return bytesToBase64(utf8Encode(String(str)))
  }

  // __lx_native_call__utils_b642buf: Base64.decode(...) -> JSON array of bytes.
  // Android emits signed Java bytes; Uint8Array(JSON.parse(...)) makes the
  // signedness irrelevant, so we emit unsigned values 0..255.
  function b642buf(str) {
    var bytes = base64ToBytes(String(str))
    var parts = new Array(bytes.length)
    for (var i = 0; i < bytes.length; i++) parts[i] = String(bytes[i])
    return '[' + parts.join(',') + ']'
  }

  // __lx_native_call__utils_str2md5: URLDecoder.decode(str, UTF-8) then MD5 hex
  function str2md5(str) {
    return md5Hex(urlDecodeBytes(String(str)))
  }

  // __lx_native_call__utils_aes_encrypt(dataB64, keyB64, ivB64, mode) -> base64
  // Empty iv selects the Android ECB overload (preload passes '' for ecb).
  function aesEncrypt(dataBase64, keyBase64, ivBase64, mode) {
    var data = base64ToBytes(String(dataBase64 == null ? '' : dataBase64))
    var key = base64ToBytes(String(keyBase64 == null ? '' : keyBase64))
    var iv = String(ivBase64 == null ? '' : ivBase64)
    var m = String(mode == null ? '' : mode)
    if (iv === '') {
      if (/CBC/i.test(m)) throw new Error('AES CBC requires an IV')
      return bytesToBase64(aesEncryptBytes(data, key, [], m))
    }
    return bytesToBase64(aesEncryptBytes(data, key, base64ToBytes(iv), m))
  }

  // __lx_native_call__utils_rsa_encrypt(dataB64, key, padding) -> base64
  // Only RSA/ECB/NoPadding (raw RSA) is used by the preload; the Android
  // public-key overload takes an X.509 SPKI DER key in base64.
  function rsaEncrypt(dataBase64, publicKeyBase64, padding) {
    var pad = String(padding == null ? '' : padding).toUpperCase()
    if (pad !== 'RSA/ECB/NOPADDING') throw new Error('Unsupported RSA padding: ' + padding)
    var data = base64ToBytes(String(dataBase64 == null ? '' : dataBase64))
    var key = parseRsaPublicKey(String(publicKeyBase64 == null ? '' : publicKeyBase64))
    var k = Math.ceil(bnBitLength(key.n) / 8)
    if (data.length > k) throw new Error('RSA input too long for modulus')
    var padded = []
    for (var i = 0; i < k - data.length; i++) padded.push(0)
    for (var j = 0; j < data.length; j++) padded.push(data[j])
    var m = bnFromBytesBE(padded)
    var c = bnModPow(m, key.e, key.n)
    return bytesToBase64(bnToBytesBE(c, k))
  }

  return {
    utf8Encode: utf8Encode,
    utf8Decode: utf8Decode,
    bytesToBase64: bytesToBase64,
    base64ToBytes: base64ToBytes,
    md5Hex: md5Hex,
    urlDecodeBytes: urlDecodeBytes,
    aesEncryptBytes: aesEncryptBytes,
    aesEncrypt: aesEncrypt,
    parseRsaPublicKey: parseRsaPublicKey,
    rsaEncrypt: rsaEncrypt,
    str2b64: str2b64,
    b642buf: b642buf,
    str2md5: str2md5,
  }
})
