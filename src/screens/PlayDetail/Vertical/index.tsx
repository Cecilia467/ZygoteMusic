import { memo, useRef, useEffect, useState } from 'react'
import { View, AppState, StyleSheet } from 'react-native'
import { screenkeepAwake, screenUnkeepAwake } from '@/utils/nativeModules/utils'
import commonState, { type InitState as CommonState } from '@/store/common/state'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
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

type PlayerView = 'cover' | 'lyrics'

export default memo(function Vertical({ componentId }: { componentId: string }) {
  const [activeView, setActiveView] = useState<PlayerView>('cover')
  const [lyricsOpened, setLyricsOpened] = useState(false)
  const showLyricRef = useRef(false)
  const langId = useSettingValue('common.langId')
  const labels = VIEW_LABELS[langId ?? 'zh_cn']
  const showLyric = activeView === 'lyrics'
  const musicInfo = usePlayerMusicInfo()
  const hasMusic = !!musicInfo.id

  const selectView = (view: PlayerView) => {
    if (view === activeView) return

    setActiveView(view)
    showLyricRef.current = view === 'lyrics'
    if (showLyricRef.current) {
      setLyricsOpened(true)
      if (!commonState.componentIds.comment && AppState.currentState === 'active') screenkeepAwake()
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
      <View style={styles.content}>
        {hasMusic
          ? <>
              <View
                style={[StyleSheet.absoluteFill, showLyric && styles.hidden]}
                pointerEvents={showLyric ? 'none' : 'auto'}
                accessibilityElementsHidden={showLyric}
                importantForAccessibility={showLyric ? 'no-hide-descendants' : 'auto'}
              >
                <Pic componentId={componentId} />
              </View>
              {lyricsOpened && (
                <View
                  style={[StyleSheet.absoluteFill, !showLyric && styles.hidden]}
                  pointerEvents={showLyric ? 'auto' : 'none'}
                  accessibilityElementsHidden={!showLyric}
                  importantForAccessibility={showLyric ? 'auto' : 'no-hide-descendants'}
                >
                  <Lyric />
                </View>
              )}
            </>
          : <EmptyPlayer />}
      </View>
      {hasMusic
        ? (
          <View
            className="flex-row justify-center gap-2 pb-2"
            accessibilityRole="tablist"
          >
            {(['cover', 'lyrics'] as const).map((view, index) => {
              const selected = view === activeView
              return (
                <Button
                  key={view}
                  variant={selected ? 'default' : 'outline'}
                  size="lg"
                  role="tab"
                  accessibilityState={{ selected }}
                  onPress={() => { selectView(view) }}
                >
                  <Text>{labels[index]}</Text>
                </Button>
              )
            })}
          </View>
          )
        : null}
      <Player />
    </>
  )
})

const styles = StyleSheet.create({
  content: { flex: 1 },
  hidden: { opacity: 0 },
})
