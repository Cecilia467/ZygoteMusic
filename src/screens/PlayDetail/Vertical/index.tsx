import { memo, useRef, useEffect, useState } from 'react'
import { View, AppState } from 'react-native'
import { Button } from '@/components/ui/button'
import PagerView, { type PagerViewOnPageSelectedEvent, type PageScrollStateChangedNativeEvent } from 'react-native-pager-view'
import { screenkeepAwake, screenUnkeepAwake } from '@/utils/nativeModules/utils'
import commonState from '@/store/common/state'
import usePlayerMotion from '@/components/player/usePlayerMotion'
import { useSettingValue } from '@/store/setting/hook'
import { usePlayerMusicInfo } from '@/store/player/hook'
import Header from './components/Header'
import Player from './Player'
import Pic from './Pic'
import Lyric from './Lyric'
import EmptyPlayer from '../components/EmptyPlayer'

const VIEW_LABELS = {
  zh_cn: ['封面', '歌词'],
  zh_tw: ['封面', '歌詞'],
  en_us: ['Cover', 'Lyrics'],
} as const

function PlayerPages({ componentId }: { componentId: string }) {
  const pager = useRef<PagerView>(null)
  const motion = usePlayerMotion()
  const [showLyric, setShowLyric] = useState(false)
  const [lyricsOpened, setLyricsOpened] = useState(false)
  const langId = useSettingValue('common.langId')
  const labels = VIEW_LABELS[langId ?? 'zh_cn']

  const selectPage = (index: number) => {
    if (index === 1) setLyricsOpened(true)
    if (motion) pager.current?.setPage(index)
    else pager.current?.setPageWithoutAnimation(index)
  }

  useEffect(() => {
    if (!showLyric) return
    const syncScreen = () => {
      if (!commonState.componentIds.comment && AppState.currentState === 'active') screenkeepAwake()
      else screenUnkeepAwake()
    }
    syncScreen()
    const listener = AppState.addEventListener('change', syncScreen)
    global.state_event.on('componentIdsUpdated', syncScreen)
    return () => {
      global.state_event.off('componentIdsUpdated', syncScreen)
      listener.remove()
      screenUnkeepAwake()
    }
  }, [showLyric])

  return (
    <>
      <PagerView
        ref={pager}
        style={{ flex: 1 }}
        initialPage={0}
        orientation="horizontal"
        overScrollMode="never"
        overdrag={false}
        onPageScrollStateChanged={({ nativeEvent }: PageScrollStateChangedNativeEvent) => {
          if (nativeEvent.pageScrollState === 'dragging') setLyricsOpened(true)
        }}
        onPageSelected={({ nativeEvent }: PagerViewOnPageSelectedEvent) => {
          // 点击和手势统一以原生选页结果为准，取消拖动不改变指示器或屏幕常亮状态。
          if (nativeEvent.position === 1) setLyricsOpened(true)
          setShowLyric(nativeEvent.position === 1)
        }}
      >
        <View
          key="cover"
          collapsable={false}
          accessibilityElementsHidden={showLyric}
          importantForAccessibility={showLyric ? 'no-hide-descendants' : 'auto'}
        >
          <Pic componentId={componentId} />
        </View>
        <View
          key="lyrics"
          collapsable={false}
          accessibilityElementsHidden={!showLyric}
          importantForAccessibility={showLyric ? 'auto' : 'no-hide-descendants'}
        >
          {lyricsOpened && <Lyric />}
        </View>
      </PagerView>
      <View className="flex-row pl-3" accessibilityRole="tablist">
        {labels.map((label, index) => {
          const selected = index === (showLyric ? 1 : 0)
          return (
            <Button
              variant="plain"
              key={index}
              className={`size-11 justify-center ${index === 0 ? 'items-end pr-1' : 'items-start pl-1'}`}
              role="tab"
              accessibilityLabel={label}
              accessibilityState={{ selected }}
              onPress={() => { selectPage(index) }}
            >
              <View className={selected ? 'h-1 w-7 bg-primary-line' : 'h-0.5 w-7 bg-primary-line opacity-40'} />
            </Button>
          )
        })}
      </View>
    </>
  )
}

export default memo(function Vertical({ componentId }: { componentId: string }) {
  const musicInfo = usePlayerMusicInfo()
  return (
    <>
      <Header />
      {musicInfo.id ? <PlayerPages componentId={componentId} /> : <EmptyPlayer />}
      <Player />
    </>
  )
})
