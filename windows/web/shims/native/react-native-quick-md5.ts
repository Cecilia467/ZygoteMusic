// Pure-JS replacement for react-native-quick-md5. The app uses stringMd5 for
// cache keys and API signatures; the implementation hashes UTF-8 bytes, which
// matches the Android native module and SparkMD5's `append(string)` behavior.
import { md5Hex, md5HexBytes } from './crypto/md5'
import { binaryStringToBytes, utf8Encode } from '@web/bridge/codec'

export function stringMd5(data: string): string {
  return md5Hex(String(data ?? ''))
}

export function binaryMd5(data: string | ArrayBuffer | ArrayBufferView): string {
  if (typeof data === 'string') return md5HexBytes(binaryStringToBytes(data))
  if (data instanceof ArrayBuffer) return md5HexBytes(new Uint8Array(data))
  if (ArrayBuffer.isView(data)) return md5HexBytes(new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
  return md5HexBytes(utf8Encode(String(data)))
}

export default { stringMd5, binaryMd5 }
