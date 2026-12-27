import { useCallback, useEffect } from 'react'
import { View } from 'react-native'
import PageContent from '@/components/PageContent'
import PlayerBar from '@/components/player/PlayerBar'
import SwipeGestureView from '@/components/common/SwipeGestureView'
import { setComponentId, setNavActiveId } from '@/core/common'
import { COMPONENT_IDS } from '@/config/constant'
import { useNavActiveId } from '@/store/common/hook'
import commonState from '@/store/common/state'
import { useBackHandler } from '@/utils/hooks/useBackHandler'
import Header from './Header'
import BottomNav from './BottomNav'
import SideNav from './SideNav'
import HomePage from './HomePage'
import { getParentPage } from './getParentPage'
import GlobalAlert from '@/components/common/GlobalAlert'
import { navigations } from '@/navigation'
import settingState from '@/store/setting/state'
import useWideLayout from '@/utils/hooks/useWideLayout'


const handleBack = () => {
  if (Object.keys(commonState.componentIds).length !== 1 || !commonState.componentIds.home) return false
  const parent = getParentPage(commonState.navActiveId)
  if (!parent) return false
  setNavActiveId(parent)
  return true
}

interface Props {
  componentId: string
}


export default ({ componentId }: Props) => {
  const activeId = useNavActiveId()
  const isWide = useWideLayout()
  const parent = getParentPage(activeId)
  useBackHandler(handleBack)
  const handleSwipeBack = useCallback(() => {
    if (parent) setNavActiveId(parent)
  }, [parent])

  useEffect(() => {
    setComponentId(COMPONENT_IDS.home, componentId)

    if (settingState.setting['player.startupPushPlayDetailScreen']) {
      navigations.pushPlayDetailScreen(componentId, true)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <>
      <PageContent componentId={componentId}>
        {isWide ? (
          <View style={{ flex: 1, flexDirection: 'row', minHeight: 0 }}>
            <SideNav activeId={activeId} />
            <SwipeGestureView
              direction="right"
              enabled={parent != null}
              onSwipe={handleSwipeBack}
              style={{ flex: 1, minWidth: 0 }}
            >
              <Header activeId={activeId} />
              <View style={{ flex: 1, overflow: 'hidden' }}>
                <HomePage activeId={activeId} />
              </View>
            </SwipeGestureView>
          </View>
        ) : (
          <SwipeGestureView direction="right" enabled={parent != null} onSwipe={handleSwipeBack}>
            <Header activeId={activeId} />
            <View style={{ flex: 1, overflow: 'hidden' }}>
              <HomePage activeId={activeId} />
            </View>
          </SwipeGestureView>
        )}
        <PlayerBar isHome />
        {isWide ? null : <BottomNav activeId={activeId} />}
      </PageContent>
      <GlobalAlert />
    </>
  )
}
