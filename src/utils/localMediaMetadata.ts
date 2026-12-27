import { temporaryDirectoryPath, readDir, unlink, extname } from '@/utils/fs'
import { readPic as _readPic } from 'react-native-local-media-metadata'
import * as _localMedia from 'react-native-local-media-metadata'
import type { MusicMetadata } from 'react-native-local-media-metadata'
export {
  type MusicMetadata,
  type MusicMetadataFull,
  readMetadata,
  writeMetadata,
  writePic,
  readLyric,
  writeLyric,
} from 'react-native-local-media-metadata'

export interface MediaTagsPatch {
  metadata?: MusicMetadata
  picturePath?: string
  lyric?: string
}

/**
 * Web/UWP: one whole-file read + atomic rewrite (writeMediaTags in the shim).
 * Android: the native module has no batch writer, so fall back to the three
 * individual jaudiotagger-backed calls.
 */
export const writeMediaTags = async(filePath: string, patch: MediaTagsPatch): Promise<boolean | undefined> => {
  const mod: any = _localMedia
  if (typeof mod.writeMediaTags === 'function') {
    // Web/UWP shim returns true when tags were embedded, false when it wrote a
    // sidecar next to the temporary file instead (raw ADTS / unsupported / failed).
    return await mod.writeMediaTags(filePath, patch)
  }
  if (patch.metadata) await mod.writeMetadata(filePath, patch.metadata)
  if (patch.picturePath) await mod.writePic(filePath, patch.picturePath)
  if (patch.lyric !== undefined) await mod.writeLyric(filePath, patch.lyric)
}

let cleared = false
const picCachePath = temporaryDirectoryPath + '/local-media-metadata'

export const scanAudioFiles = async(dirPath: string) => {
  const audioExts = new Set(['mp3', 'flac', 'wav', 'ogg', 'opus', 'm4a', 'aac', 'ape', 'wma'])
  const out: Awaited<ReturnType<typeof readDir>> = []
  const visited = new Set<string>()
  const walk = async(dir: string, depth: number): Promise<void> => {
    if (depth > 12 || visited.has(dir)) return
    visited.add(dir)
    let files: Awaited<ReturnType<typeof readDir>>
    try {
      files = await readDir(dir)
    } catch (err) {
      if (depth === 0) throw err
      return
    }
    for (const file of files) {
      if (file.isDirectory) {
        await walk(file.path, depth + 1)
        continue
      }
      const ext = extname(file.name ?? '').toLowerCase()
      if (file.mimeType?.startsWith('audio/') || audioExts.has(ext)) out.push(file)
    }
  }
  // Music libraries are normally Artist/Album/track; recurse instead of only
  // looking at the top level. Depth limit + visited set guard against cycles.
  await walk(dirPath, 0)
  return out
}

const clearPicCache = async() => {
  try {
    await unlink(picCachePath)
  } catch {
    // ENOENT / read-only cache path must not break embedded artwork reads.
  } finally {
    cleared = true
  }
}

export const readPic = async(dirPath: string): Promise<string> => {
  if (!cleared) await clearPicCache()
  return _readPic(dirPath, picCachePath)
}

// export interface MusicMetadata {
//   type: 'mp3' | 'flac' | 'ogg' | 'wav'
//   bitrate: string
//   interval: number
//   size: number
//   ext: 'mp3' | 'flac' | 'ogg' | 'wav'
//   albumName: string
//   singer: string
//   name: string
// }
// export const readMetadata = async(filePath: string): Promise<MusicMetadata | null> => {
//   return LocalMediaModule.readMetadata(filePath)
// }

// export const readPic = async(filePath: string): Promise<string> => {
//   return LocalMediaModule.readPic(filePath)
// }

// export const readLyric = async(filePath: string): Promise<string> => {
//   return LocalMediaModule.readLyric(filePath)
// }
