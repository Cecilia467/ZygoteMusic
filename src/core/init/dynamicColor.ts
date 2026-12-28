import { Platform } from 'react-native'
import { setThemeSeed } from '@/core/common'
import playerState from '@/store/player/state'
import settingState from '@/store/setting/state'
import { extractColorSeed, getSystemColorSeed } from '@/utils/nativeModules/color'
import { resolveThemeStyle } from '@/theme/switch'

let requestSeq = 0
let retryTimer: ReturnType<typeof setTimeout> | null = null
const MAX_EXTRACT_RETRY = 3
const RETRY_DELAY = 4000
const syncState = {
  // Last cover/source key whose seed was successfully resolved (or intentionally
  // left without a cover). Failed extractions are never stored here, otherwise a
  // single transient failure would pin the theme to the static palette until the
  // next song.
  lastKey: '',
  // Last successfully extracted seed. Kept when the next cover fails to resolve
  // or the artwork is temporarily empty, so the theme does not flash back to
  // static MD3 while playback/artwork is still settling.
  lastSeed: null as string | null,
  failKey: '',
  failCount: 0,
}

const clearRetry = () => {
  if (retryTimer != null) {
    clearTimeout(retryTimer)
    retryTimer = null
  }
}

const toUri = (pic: string) => {
  // Protocol-relative URLs (Bilibili's image CDN uses `//i0.hdslb.com/...`) must
  // not be treated as local absolute paths.
  if (pic.startsWith('//')) return `https:${pic}`
  if (pic.startsWith('/')) return `file://${pic}`
  return pic
}

const sync = async() => {
  const setting = settingState.setting
  const style = setting['theme.style']
  const effectiveStyle = resolveThemeStyle(style, setting['theme.switch'] ?? true)
  const enabled = Platform.OS === 'android' && setting['theme.dynamicColor'] && (effectiveStyle === 'md3' || effectiveStyle === 'md3e')
  if (!enabled) {
    clearRetry()
    requestSeq++
    syncState.lastKey = ''
    syncState.lastSeed = null
    syncState.failKey = ''
    syncState.failCount = 0
    setThemeSeed(null)
    return
  }
  const source = setting['theme.dynamicColorSource'] === 'system' ? 'system' : 'cover'
  const pic = String(playerState.musicInfo.pic ?? '').trim()
  const key = `${source}|${pic}`
  if (key === syncState.lastKey) return
  // Cover source without a cover yet: `setPlayMusicInfo` publishes `pic: null`
  // before `loadArtwork` resolves it. Keep the last good seed and wait for the
  // cover URL to arrive instead of dropping the theme to static MD3.
  if (!pic && source === 'cover') {
    clearRetry()
    syncState.lastKey = key
    return
  }
  clearRetry()
  const seq = ++requestSeq
  let seed: string | null = null
  if (source === 'system') {
    seed = await getSystemColorSeed()
    if (!seed && pic) seed = await extractColorSeed(toUri(pic))
  } else if (pic) {
    seed = await extractColorSeed(toUri(pic))
  }
  if (seq !== requestSeq) return
  if (seed) {
    syncState.lastKey = key
    syncState.lastSeed = seed
    syncState.failKey = ''
    syncState.failCount = 0
    setThemeSeed(seed)
    return
  }
  // Extraction failed (transient network error, rate limit, grayscale cover...).
  // Keep the last good seed, do not mark this key as resolved, and retry a few
  // times with linear backoff so a temporary failure can recover on its own.
  if (syncState.lastSeed) setThemeSeed(syncState.lastSeed)
  if (syncState.failKey !== key) {
    syncState.failKey = key
    syncState.failCount = 0
  }
  syncState.failCount++
  if (syncState.failCount <= MAX_EXTRACT_RETRY) {
    clearRetry()
    retryTimer = setTimeout(() => {
      retryTimer = null
      void sync()
    }, RETRY_DELAY * syncState.failCount)
  }
}

export default async() => {
  void sync()
  global.state_event.on('playerMusicInfoChanged', () => { void sync() })
  global.state_event.on('configUpdated', keys => {
    if (keys.includes('theme.dynamicColor') || keys.includes('theme.dynamicColorSource') || keys.includes('theme.style') || keys.includes('theme.switch')) {
      void sync()
    }
  })
}
