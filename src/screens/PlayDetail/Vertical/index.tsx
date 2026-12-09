import { memo, useState, useRef, useEffect } from 'react'
import { View, AppState, StyleSheet } from 'react-native'
import PagerView, { type PagerViewOnPageSelectedEvent } from 'react-native-pager-view'
import { screenkeepAwake, screenUnkeepAwake } from '@/utils/nativeModules/utils'
import commonState, { type InitState as CommonState } from '@/store/common/state'
import Header from './components/Header'
import Player from './Player'
import Pic from './Pic'
import Lyric from './Lyric'

export default memo(function Vertical({ componentId }: { componentId: string }) {
  const [pageIndex, setPageIndex] = useState(0)
  const [lyricsOpened, setLyricsOpened] = useState(false)
  const showLyricRef = useRef(false)

  const onPageSelected = ({ nativeEvent }: PagerViewOnPageSelectedEvent) => {
    const index = Number(nativeEvent.position)
    setPageIndex(index)
    showLyricRef.current = index === 1
    if (showLyricRef.current) {
      setLyricsOpened(true)
      screenkeepAwake()
    } else {
      screenUnkeepAwake()
    }
  }

  useEffect(() => {
    const appstateListener = AppState.addEventListener('change', (state) => {
      switch (state) {
        case 'active':
          if (showLyricRef.current && !commonState.componentIds.comment) screenkeepAwake()
          break
        case 'background':
          screenUnkeepAwake()
          break
      }
    })

    const handleComponentIdsChange = (ids: CommonState['componentIds']) => {
      if (ids.comment) screenUnkeepAwake()
      else if (showLyricRef.current && AppState.currentState == 'active') screenkeepAwake()
    }

    global.state_event.on('componentIdsUpdated', handleComponentIdsChange)

    return () => {
      global.state_event.off('componentIdsUpdated', handleComponentIdsChange)
      appstateListener.remove()
      screenUnkeepAwake()
    }
  }, [])

  return (
    <>
      <Header />
      <PagerView onPageSelected={onPageSelected} style={styles.pager}>
        <View collapsable={false} style={styles.page}>
          <Pic componentId={componentId} />
        </View>
        <View collapsable={false} style={styles.page}>
          {lyricsOpened && <Lyric />}
        </View>
      </PagerView>
      <View className="flex-row gap-1.5 px-6 pb-3" accessible={false}>
        <View className={pageIndex === 0 ? 'h-0.5 w-5 bg-foreground' : 'h-0.5 w-5 bg-foreground opacity-30'} />
        <View className={pageIndex === 1 ? 'h-0.5 w-5 bg-foreground' : 'h-0.5 w-5 bg-foreground opacity-30'} />
      </View>
      <Player />
    </>
  )
})

const styles = StyleSheet.create({
  pager: { flex: 1 },
  page: { width: '100%', height: '100%' },
})
