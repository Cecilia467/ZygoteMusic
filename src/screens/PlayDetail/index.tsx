import { useEffect } from 'react'
import { View } from 'react-native'
import { useHorizontalMode } from '@/utils/hooks'
import StatusBar from '@/components/common/StatusBar'
import PageContent from '@/components/PageContent'
import { setComponentId } from '@/core/common'
import { COMPONENT_IDS } from '@/config/constant'
import { useBgPic } from '@/store/common/hook'
import Vertical from './Vertical'
import Horizontal from './Horizontal'

export default function PlayDetail({ componentId }: { componentId: string }) {
  const isHorizontalMode = useHorizontalMode()
  const bgPic = useBgPic()

  useEffect(() => {
    setComponentId(COMPONENT_IDS.playDetail, componentId)
  }, [componentId])

  return (
    <PageContent>
      <View className={bgPic ? 'flex-1' : 'flex-1 bg-background'}>
        <StatusBar />
        {isHorizontalMode ? <Horizontal componentId={componentId} /> : <Vertical componentId={componentId} />}
      </View>
    </PageContent>
  )
}
