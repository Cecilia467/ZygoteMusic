import { memo } from 'react'
import { ScrollView } from 'react-native'

import Basic from '../settings/Basic'
import Appearance from '../settings/Appearance'
import Player from '../settings/Player'
import LyricDesktop from '../settings/LyricDesktop'
import Search from '../settings/Search'
import List from '../settings/List'
import Download from '../settings/Download'
import Source from '../settings/Source'
import Backup from '../settings/Backup'
import Other from '../settings/Other'
import { createStyle } from '@/utils/tools'
import { SETTING_SCREENS, type SettingScreenIds } from '../Main'


const styles = createStyle({
  list: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 8,
    paddingTop: 16,
    paddingBottom: 16,
  },
})

const ListItem = memo(({
  id,
}: { id: SettingScreenIds }) => {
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
    case 'basic': return <Basic />
  }
}, () => true)

export default () => {
  return (
    <ScrollView
      style={styles.list}
      keyboardShouldPersistTaps={'always'}
      contentContainerStyle={styles.content}
    >
      {SETTING_SCREENS.map(id => <ListItem key={id} id={id} />)}
    </ScrollView>
  )
}
