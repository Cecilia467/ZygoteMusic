import { Platform } from 'react-native'
import { setThemeSeed } from '@/core/common'
import playerState from '@/store/player/state'
import settingState from '@/store/setting/state'
import { extractColorSeed, getSystemColorSeed } from '@/utils/nativeModules/color'

let requestSeq = 0
const syncState = { lastKey: '' }

const toUri = (pic: string) => {
  if (pic.startsWith('/')) return `file://${pic}`
  return pic
}

const sync = async() => {
  const setting = settingState.setting
  const style = setting['theme.style']
  const enabled = Platform.OS === 'android' && setting['theme.dynamicColor'] && (style === 'md3' || style === 'md3e')
  if (!enabled) {
    requestSeq++
    syncState.lastKey = ''
    setThemeSeed(null)
    return
  }
  const source = setting['theme.dynamicColorSource'] === 'system' ? 'system' : 'cover'
  const pic = String(playerState.musicInfo.pic ?? '').trim()
  const key = `${source}|${pic}`
  if (key === syncState.lastKey) return
  const seq = ++requestSeq
  let seed: string | null = null
  if (source === 'system') {
    seed = await getSystemColorSeed()
    if (!seed && pic) seed = await extractColorSeed(toUri(pic))
  } else if (pic) {
    seed = await extractColorSeed(toUri(pic))
  }
  if (seq !== requestSeq) return
  syncState.lastKey = key
  setThemeSeed(seed)
}

export default async() => {
  void sync()
  global.state_event.on('playerMusicInfoChanged', () => { void sync() })
  global.state_event.on('configUpdated', keys => {
    if (keys.includes('theme.dynamicColor') || keys.includes('theme.dynamicColorSource') || keys.includes('theme.style')) {
      void sync()
    }
  })
}
