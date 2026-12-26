// JS implementation of Android's CryptoModule (android/.../crypto/CryptoModule.java).
//
// Installed as NativeModules.CryptoModule by installNativeModules(). The app
// wrapper src/utils/nativeModules/crypto.ts calls:
//   generateRsaKey() -> {publicKey, privateKey}  (base64 SPKI / PKCS#8, no PEM)
//   rsaEncrypt(text, key, padding) / rsaEncryptSync   text/key base64; '' on error
//   rsaDecrypt(text, key, padding) / rsaDecryptSync   text/key base64; plaintext UTF-8 string; '' on error
//   aesEncrypt(text, key, iv, mode) / aesEncryptSync  base64 in/out; '' on error
//   aesDecrypt(text, key, iv, mode) / aesDecryptSync  base64 in -> UTF-8 string; '' on error
//   sha1(input) -> lower-case hex of UTF-8 bytes
//
// All algorithms are pure JS (see ./crypto/*) so they work on EdgeHTML 15
// where crypto.subtle is missing. Async variants resolve with the same value
// as the sync ones (the Android module resolved synchronously too).

import { aesDecryptSync, aesEncryptSync } from './crypto/aes.ts'
import { rsaDecryptSync, rsaEncryptSync, generateRsaKeyPair } from './crypto/rsa.ts'
import { sha1Hex } from './crypto/sha1.ts'

export interface CryptoModuleShape {
  generateRsaKey: () => Promise<{ publicKey: string, privateKey: string }>
  rsaEncrypt: (text: string, key: string, padding: string) => Promise<string>
  rsaDecrypt: (text: string, key: string, padding: string) => Promise<string>
  rsaEncryptSync: (text: string, key: string, padding: string) => string
  rsaDecryptSync: (text: string, key: string, padding: string) => string
  aesEncrypt: (text: string, key: string, iv: string, mode: string) => Promise<string>
  aesDecrypt: (text: string, key: string, iv: string, mode: string) => Promise<string>
  aesEncryptSync: (text: string, key: string, iv: string, mode: string) => string
  aesDecryptSync: (text: string, key: string, iv: string, mode: string) => string
  sha1: (input: string) => Promise<string>
}

function toText(value: any): string {
  if (typeof value === 'string') return value
  if (value == null) return ''
  // Buffer / Uint8Array passed to aesDecryptSync (e.g. wy eapiDecrypt): treat as
  // UTF-8 bytes (the Java bridge would have coerced it to a string).
  try {
    if (value instanceof Uint8Array) {
      let out = ''
      for (let i = 0; i < value.length; i++) out += String.fromCharCode(value[i])
      return out
    }
    return String(value)
  } catch {
    return ''
  }
}

/** Build the CryptoModule object without installing it (used by tests). */
export function createCryptoModule(): CryptoModuleShape {
  const resolved = <T>(value: T): Promise<T> => Promise.resolve(value)
  return {
    generateRsaKey: () => generateRsaKeyPair(),
    rsaEncrypt: (text, key, padding) => resolved(rsaEncryptSync(toText(text), toText(key), toText(padding))),
    rsaDecrypt: (text, key, padding) => resolved(rsaDecryptSync(toText(text), toText(key), toText(padding))),
    rsaEncryptSync: (text, key, padding) => rsaEncryptSync(toText(text), toText(key), toText(padding)),
    rsaDecryptSync: (text, key, padding) => rsaDecryptSync(toText(text), toText(key), toText(padding)),
    aesEncrypt: (text, key, iv, mode) => resolved(aesEncryptSync(text, toText(key), toText(iv), toText(mode))),
    aesDecrypt: (text, key, iv, mode) => resolved(aesDecryptSync(text, toText(key), toText(iv), toText(mode))),
    aesEncryptSync: (text, key, iv, mode) => aesEncryptSync(text, toText(key), toText(iv), toText(mode)),
    aesDecryptSync: (text, key, iv, mode) => aesDecryptSync(text, toText(key), toText(iv), toText(mode)),
    sha1: (input) => resolved(sha1Hex(toText(input))),
  }
}

export function installCryptoModule(NativeModules: Record<string, any>): void {
  NativeModules.CryptoModule = createCryptoModule()
}
