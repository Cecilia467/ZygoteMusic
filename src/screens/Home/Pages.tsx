import { type ComponentType } from 'react'
import { type NAV_ID_Type, type SettingPageId } from '@/config/constant'
import Search from './Views/Search'
import Leaderboard from './Views/Leaderboard'
import SongList from './Views/SongList'
import My from './Views/My'
import Mylist from './Views/Mylist'
import Download from './Views/Download'
import Setting from './Views/Setting'
import About from './Views/Setting/settings/About'

export const pages: Record<Exclude<NAV_ID_Type, SettingPageId>, ComponentType> = {
  nav_search: Search,
  nav_top: Leaderboard,
  nav_songlist: SongList,
  nav_my: My,
  nav_love: Mylist,
  setting_about: About,
  download: Download,
  nav_setting: Setting,
}
