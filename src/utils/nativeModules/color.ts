import { NativeModules, Platform } from 'react-native'

const ColorModule = NativeModules.ColorModule as {
  extractSeed?: (url: string) => Promise<string | null>
  getSystemSeed?: () => Promise<string | null>
} | undefined

const normalize = (value: unknown): string | null => {
  if (typeof value !== 'string') return null
  const seed = value.trim()
  return /^#[0-9a-f]{6}$/i.test(seed) ? seed : null
}

/** Extract a dominant cover colour. Resolves null on unsupported platforms or failures. */
export const extractColorSeed = async(url: string): Promise<string | null> => {
  if (Platform.OS !== 'android' || !ColorModule?.extractSeed || !url) return null
  try {
    return normalize(await ColorModule.extractSeed(url))
  } catch {
    return null
  }
}

/** Android 12+ Monet accent colour; resolves null on older Android or failures. */
export const getSystemColorSeed = async(): Promise<string | null> => {
  if (Platform.OS !== 'android' || !ColorModule?.getSystemSeed) return null
  try {
    return normalize(await ColorModule.getSystemSeed())
  } catch {
    return null
  }
}
