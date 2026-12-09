import { forwardRef, useImperativeHandle, useMemo, useState } from 'react'

import Basic from './settings/Basic'
import Appearance from './settings/Appearance'
import Player from './settings/Player'
import LyricDesktop from './settings/LyricDesktop'
import Search from './settings/Search'
import List from './settings/List'
import Download from './settings/Download'
import Source from './settings/Source'
import Backup from './settings/Backup'
import Other from './settings/Other'

export const SETTING_SCREENS = [
  'basic',
  'appearance',
  'player',
  'lyric_desktop',
  'search',
  'list',
  'download',
  'source',
  'backup',
  'other',
] as const

export type SettingScreenIds = typeof SETTING_SCREENS[number]

// interface MainProps {
//   onUpdateActiveId: (id: string) => void
// }
export interface MainType {
  setActiveId: (id: SettingScreenIds) => void
}

const Main = forwardRef<MainType, {}>((props, ref) => {
  const [id, setId] = useState<SettingScreenIds>(() => {
    return SETTING_SCREENS.includes(global.lx.settingActiveId as SettingScreenIds)
      ? global.lx.settingActiveId as SettingScreenIds
      : 'basic'
  })

  useImperativeHandle(ref, () => ({
    setActiveId(id) {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          setId(id)
        })
      })
    },
  }))

  const component = useMemo(() => {
    switch (id) {
      case 'appearance': return <Appearance />
      case 'player': return <Player />
      case 'lyric_desktop': return <LyricDesktop />
      case 'search': return <Search />
      case 'list': return <List />
      case 'download': return <Download />
      case 'source': return <Source />
      case 'backup': return <Backup />
      case 'other': return <Other />
      case 'basic':
      default: return <Basic />
    }
  }, [id])

  return component
})


export default Main

