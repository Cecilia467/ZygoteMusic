import { useEffect, useRef, useState } from 'react'
import { View } from 'react-native'
import { useSettingValue } from '@/store/setting/hook'
import Content from './Content'
import TagList from './TagList'
import DrawerLayoutFixed, { type DrawerLayoutFixedType } from '@/components/common/DrawerLayoutFixed'
import { COMPONENT_IDS } from '@/config/constant'
import { scaleSizeW } from '@/utils/pixelRatio'
import type { InitState as CommonState } from '@/store/common/state'
import type { Source } from '@/store/songlist/state'
import useWideLayout from '@/utils/hooks/useWideLayout'
import { useTheme } from '@/store/theme/hook'

const MAX_WIDTH = scaleSizeW(560)
const SIDEBAR_WIDTH = 260

export default () => {
  const drawer = useRef<DrawerLayoutFixedType>(null)
  const drawerLayoutPosition = useSettingValue('common.drawerLayoutPosition')
  const isWide = useWideLayout()
  const theme = useTheme()
  const [tagInfo, setTagInfo] = useState<{ source: Source, tagId: string }>({ source: 'kw', tagId: '' })

  useEffect(() => {
    if (isWide) return
    const handleFixDrawer = (id: CommonState['navActiveId']) => {
      if (id == 'nav_songlist') drawer.current?.fixWidth()
    }
    const handleShow = () => {
      requestAnimationFrame(() => {
        drawer.current?.openDrawer()
      })
    }
    const handleHide = () => {
      drawer.current?.closeDrawer()
    }

    global.state_event.on('navActiveIdUpdated', handleFixDrawer)
    global.app_event.on('showSonglistTagList', handleShow)
    global.app_event.on('hideSonglistTagList', handleHide)

    return () => {
      global.state_event.off('navActiveIdUpdated', handleFixDrawer)
      global.app_event.off('showSonglistTagList', handleShow)
      global.app_event.off('hideSonglistTagList', handleHide)
    }
  }, [isWide])

  // Tablet / desktop: pin the tag picker as a sidebar instead of hiding it
  // behind the "标签" button, so filtering playlists is a single click.
  if (isWide) {
    return (
      <View style={{ flex: 1, flexDirection: 'row', minHeight: 0 }}>
        <View style={{ width: SIDEBAR_WIDTH, flexShrink: 0, borderRightWidth: 1, borderRightColor: theme['c-border-background'], overflow: 'hidden' }}>
          <TagList source={tagInfo.source} activeTagId={tagInfo.tagId} pinned />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Content onInfoChange={setTagInfo} />
        </View>
      </View>
    )
  }

  const navigationView = () => <TagList />

  return (
    <DrawerLayoutFixed
      ref={drawer}
      visibleNavNames={[COMPONENT_IDS.home]}
      widthPercentage={0.8}
      widthPercentageMax={MAX_WIDTH}
      drawerPosition={drawerLayoutPosition}
      renderNavigationView={navigationView}
    >
      <Content />
    </DrawerLayoutFixed>
  )
}
