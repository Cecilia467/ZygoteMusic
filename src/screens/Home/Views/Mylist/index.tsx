import { useEffect, useRef } from 'react'
import { View } from 'react-native'
import MusicList from './MusicList'
import MyList from './MyList'
import DrawerLayoutFixed, { type DrawerLayoutFixedType } from '@/components/common/DrawerLayoutFixed'
import { COMPONENT_IDS } from '@/config/constant'
import { scaleSizeW } from '@/utils/pixelRatio'
import type { InitState as CommonState } from '@/store/common/state'
import { useSettingValue } from '@/store/setting/hook'
import { useTheme } from '@/store/theme/hook'
import useWideLayout from '@/utils/hooks/useWideLayout'

const MAX_WIDTH = scaleSizeW(400)
const SIDEBAR_WIDTH = 260

export default () => {
  const drawer = useRef<DrawerLayoutFixedType>(null)
  const drawerLayoutPosition = useSettingValue('common.drawerLayoutPosition')
  const isWide = useWideLayout()
  const theme = useTheme()

  useEffect(() => {
    if (isWide) return
    const handleFixDrawer = (id: CommonState['navActiveId']) => {
      if (id == 'nav_love') drawer.current?.fixWidth()
    }
    const changeVisible = (visible: boolean) => {
      if (visible) {
        requestAnimationFrame(() => {
          drawer.current?.openDrawer()
        })
      } else {
        drawer.current?.closeDrawer()
      }
    }

    global.state_event.on('navActiveIdUpdated', handleFixDrawer)
    global.app_event.on('changeLoveListVisible', changeVisible)

    return () => {
      global.state_event.off('navActiveIdUpdated', handleFixDrawer)
      global.app_event.off('changeLoveListVisible', changeVisible)
    }
  }, [isWide])

  // Tablet / desktop: keep the playlist library permanently visible on the
  // left instead of hiding it behind the "试听列表" header button.
  if (isWide) {
    return (
      <View style={{ flex: 1, flexDirection: 'row', minHeight: 0 }}>
        <View style={{ width: SIDEBAR_WIDTH, flexShrink: 0, borderRightWidth: 1, borderRightColor: theme['c-border-background'], overflow: 'hidden' }}>
          <MyList pinned />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <MusicList />
        </View>
      </View>
    )
  }

  const navigationView = () => <MyList />

  return (
    <DrawerLayoutFixed
      ref={drawer}
      visibleNavNames={[COMPONENT_IDS.home]}
      widthPercentage={0.82}
      widthPercentageMax={MAX_WIDTH}
      drawerPosition={drawerLayoutPosition}
      renderNavigationView={navigationView}
    >
      <MusicList />
    </DrawerLayoutFixed>
  )
}
