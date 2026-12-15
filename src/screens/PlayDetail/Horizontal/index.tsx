import { memo, useEffect } from 'react'
import { View, AppState } from 'react-native'
import { Separator } from '@/components/ui/separator'
import { screenkeepAwake, screenUnkeepAwake } from '@/utils/nativeModules/utils'
import commonState, { type InitState as CommonState } from '@/store/common/state'
import { usePlayerMusicInfo } from '@/store/player/hook'
import Header from './components/Header'
import MoreBtn from './MoreBtn'
import Pic from './Pic'
import Lyric from './Lyric'
import Player from './Player'
import EmptyPlayer from '../components/EmptyPlayer'

export default memo(function Horizontal({ componentId }: { componentId: string }) {
  const musicInfo = usePlayerMusicInfo()
  const hasMusic = !!musicInfo.id

  useEffect(() => {
    screenkeepAwake()
    const appstateListener = AppState.addEventListener('change', (state) => {
      switch (state) {
        case 'active':
          if (!commonState.componentIds.comment) screenkeepAwake()
          break
        case 'background':
          screenUnkeepAwake()
          break
      }
    })

    const handleComponentIdsChange = (ids: CommonState['componentIds']) => {
      if (ids.comment) screenUnkeepAwake()
      else if (AppState.currentState == 'active') screenkeepAwake()
    }

    global.state_event.on('componentIdsUpdated', handleComponentIdsChange)

    return () => {
      global.state_event.off('componentIdsUpdated', handleComponentIdsChange)
      appstateListener.remove()
      screenUnkeepAwake()
    }
  }, [])

  return (
    <View className="flex-1 flex-row">
      <View className="min-w-0 basis-[46%]">
        <Header />
        <View className="min-h-0 flex-1 flex-row px-3">
          <MoreBtn />
          <Pic componentId={componentId} />
        </View>
        <Player />
      </View>
      <Separator orientation="vertical" />
      <View className="min-w-0 flex-1">
        {hasMusic ? <Lyric /> : <EmptyPlayer compact />}
      </View>
    </View>
  )
})
