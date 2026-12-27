import { useEffect } from 'react'
import { View } from 'react-native'
import { useHorizontalMode } from '@/utils/hooks'
import StatusBar from '@/components/common/StatusBar'
import PageContent from '@/components/PageContent'
import { setComponentId } from '@/core/common'
import { COMPONENT_IDS } from '@/config/constant'
import SwipeGestureView from '@/components/common/SwipeGestureView'
import { pop } from '@/navigation'
import Vertical from './Vertical'
import Horizontal from './Horizontal'

export default function PlayDetail({ componentId }: { componentId: string }) {
  const isHorizontalMode = useHorizontalMode()

  useEffect(() => {
    setComponentId(COMPONENT_IDS.playDetail, componentId)
  }, [componentId])

  return (
    <SwipeGestureView direction="down" follow onSwipe={() => { void pop(componentId) }}>
      <PageContent componentId={componentId}>
        <View className="flex-1">
          <StatusBar />
          {isHorizontalMode ? <Horizontal componentId={componentId} /> : <Vertical componentId={componentId} />}
        </View>
      </PageContent>
    </SwipeGestureView>
  )
}
