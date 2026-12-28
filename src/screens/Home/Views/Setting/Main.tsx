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
import Lab from './settings/Lab'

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
  setting_lab: Lab,
} satisfies Record<SettingPageId, React.ComponentType>

export default function SettingPage({ id }: { id: SettingPageId }) {
  const Section = sections[id]
  return (
    <ScrollView overScrollMode="never" bounces={false} className="flex-1" contentContainerClassName="p-4" contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Section />
    </ScrollView>
  )
}

const styles = {
  // Keep settings rows readable on desktop UWP windows instead of stretching a
  // label and its switch to opposite edges of a 1100px+ surface.
  content: { maxWidth: 760, width: '100%' as const, alignSelf: 'center' as const },
}
