// Pure-JS replacement for react-native-quick-base64.
//
// The app uses btoa() on ASCII keys (e.g. NetEase's presetKey / iv) and on
// UTF-8 text. The native module encodes the UTF-8 bytes of the input string,
// which is also what this implementation does. atob() is its inverse.
import { base64ToBytes, binaryStringToBytes, bytesToBase64, bytesToBinaryString, utf8Encode } from '@web/bridge/codec'

export function btoa(data: string): string {
  return bytesToBase64(utf8Encode(String(data ?? '')))
}

export function atob(b64: string): string {
  const bytes = base64ToBytes(String(b64 ?? ''))
  // react-native-quick-base64's atob returns a binary string.
  return bytesToBinaryString(bytes)
}

export function toByteArray(b64: string): Uint8Array {
  return base64ToBytes(String(b64 ?? ''))
}

export function fromByteArray(bytes: Uint8Array | number[]): string {
  return bytesToBase64(bytes)
}

export function byteLength(b64: string): number {
  return base64ToBytes(String(b64 ?? '')).length
}

export function trimBase64Padding(str: string): string {
  return String(str).replace(/[.=]{1,2}$/, '')
}

export function shim(): void {}
export function getNative(): Record<string, never> { return {} }

// Internal helpers used by a few callers that expect binary strings.
export { binaryStringToBytes, bytesToBinaryString }
