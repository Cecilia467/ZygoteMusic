import { ScrollView } from 'react-native'
import { type SettingPageId } from '@/config/constant'
import Basic from './settings/Basic'
import Player from './settings/Player'
import LyricDesktop from './settings/LyricDesktop'
import Search from './settings/Search'
import List from './settings/List'
import Download from './settings/Download'
import Source from './settings/Source'
import Backup from './settings/Backup'
import Other from './settings/Other'

const sections = {
  setting_basic: Basic,
  setting_player: Player,
  setting_lyric_desktop: LyricDesktop,
  setting_search: Search,
  setting_list: List,
  setting_download: Download,
  setting_source: Source,
  setting_backup: Backup,
  setting_other: Other,
} satisfies Record<SettingPageId, React.ComponentType>

export default function SettingPage({ id }: { id: SettingPageId }) {
  const Section = sections[id]
  return (
    <ScrollView overScrollMode="never" bounces={false} className="flex-1" contentContainerClassName="p-4" keyboardShouldPersistTaps="handled">
      <Section />
    </ScrollView>
  )
}
