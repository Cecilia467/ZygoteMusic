import { memo, useMemo, useEffect, useRef, useCallback, useState } from 'react'
import { View, FlatList, type FlatListProps, type LayoutChangeEvent, type NativeSyntheticEvent, type NativeScrollEvent } from 'react-native'
// import { useLayout } from '@/utils/hooks'
import { type Line, useLrcPlay, useLrcSet } from '@/plugins/lyric'
import { createStyle } from '@/utils/tools'
// import { useComponentIds } from '@/store/common/hook'
import usePlayerMotion from '@/components/player/usePlayerMotion'
import { useSettingValue } from '@/store/setting/hook'
import LyricText from '../components/LyricText'
import { setSpText } from '@/utils/pixelRatio'
import playerState from '@/store/player/state'
import { scrollTo } from '@/utils/scroll'
import PlayLine, { type PlayLineType } from '../components/PlayLine'
import { Text } from '@/components/ui/text'
import { useI18n } from '@/lang'
// import { screenkeepAwake } from '@/utils/nativeModules/utils'
// import { log } from '@/utils/log'
// import { toast } from '@/utils/tools'

type FlatListType = FlatListProps<Line>

// const useLock = () => {
//   const showCommentRef = useRef(false)


//   useEffect(() => {
//     let appstateListener = AppState.addEventListener('change', (state) => {
//       switch (state) {
//         case 'active':
//           if (showLyricRef.current && !showCommentRef.current) screenkeepAwake()
//           break
//         case 'background':
//           screenUnkeepAwake()
//           break
//       }
//     })
//     return () => {
//       appstateListener.remove()
//     }
//   }, [])
//   useEffect(() => {
//     let listener: ReturnType<typeof onNavigationComponentDidDisappearEvent>
//     showCommentRef.current = !!componentIds.comment
//     if (showCommentRef.current) {
//       if (showLyricRef.current) screenUnkeepAwake()
//       listener = onNavigationComponentDidDisappearEvent(componentIds.comment as string, () => {
//         if (showLyricRef.current && AppState.currentState == 'active') screenkeepAwake()
//       })
//     }

//     const rm = global.state_event.on('componentIdsUpdated', (ids) => {

//     })

//     return () => {
//       if (listener) listener.remove()
//     }
//   }, [])
// }

interface LineProps {
  line: Line
  lineNum: number
  activeLine: number
  onLayout: (lineNum: number, height: number, width: number) => void
}
const LrcLine = memo(({ line, lineNum, activeLine, onLayout }: LineProps) => {
  const lrcFontSize = useSettingValue('playDetail.vertical.style.lrcFontSize')
  const textAlign = useSettingValue('playDetail.style.align')
  const size = lrcFontSize / 10
  const lineHeight = setSpText(size) * 1.3

  const opacity = activeLine === lineNum ? 1 : 0.5

  const handleLayout = ({ nativeEvent }: LayoutChangeEvent) => {
    onLayout(lineNum, nativeEvent.layout.height, nativeEvent.layout.width)
  }


  // textBreakStrategy="simple" 用于解决某些设备上字体被截断的问题
  // https://stackoverflow.com/a/72822360
  return (
    <View style={styles.line} onLayout={handleLayout}>
      <LyricText style={{
        ...styles.lineText,
        textAlign,
        lineHeight,
      }} textBreakStrategy="simple" className="text-foreground" opacity={opacity} size={size}>{line.text}</LyricText>
      {
        line.extendedLyrics.map((lrc, index) => {
          return (<LyricText style={{
            ...styles.lineTranslationText,
            textAlign,
            lineHeight: lineHeight * 0.8,
          }} textBreakStrategy="simple" key={index} className="text-muted-foreground" opacity={opacity} size={size * 0.8}>{lrc}</LyricText>)
        })
      }
    </View>
  )
}, (prevProps, nextProps) => {
  return prevProps.line === nextProps.line &&
    prevProps.activeLine != nextProps.lineNum &&
    nextProps.activeLine != nextProps.lineNum
})
const wait = async() => new Promise(resolve => setTimeout(resolve, 100))
// Keep the active line close to the top edge. The old 42%-of-viewport anchor
// (and even the 180px cap) left a large, persistent blank above the first line.
const MAX_ANCHOR_OFFSET = 48
const getAnchorOffset = (listHeight: number) => Math.min(listHeight * 0.42, MAX_ANCHOR_OFFSET)

export default () => {
  const motion = usePlayerMotion()
  const t = useI18n()
  const motionRef = useRef(motion)
  motionRef.current = motion
  const lyricLines = useLrcSet()
  const { line } = useLrcPlay()
  const flatListRef = useRef<FlatList>(null)
  const playLineRef = useRef<PlayLineType>(null)
  const isPauseScrollRef = useRef(true)
  const scrollTimoutRef = useRef<NodeJS.Timeout | null>(null)
  const delayScrollTimeout = useRef<NodeJS.Timeout | null>(null)
  const lineRef = useRef({ line: 0, prevLine: 0 })
  const isFirstSetLrc = useRef(true)
  const scrollInfoRef = useRef<NativeSyntheticEvent<NativeScrollEvent>['nativeEvent'] | null>(null)
  const listLayoutInfoRef = useRef<{ spaceHeight: number, lineHeights: number[] }>({ spaceHeight: 0, lineHeights: [] })
  const scrollCancelRef = useRef<(() => void) | null>(null)
  const [listHeight, setListHeight] = useState(0)
  const listHeightRef = useRef(0)
  const anchorOffsetRef = useRef(-1)
  const isShowLyricProgressSetting = useSettingValue('playDetail.isShowLyricProgressSetting')
  // useLock()
  // const [imgUrl, setImgUrl] = useState(null)
  // const theme = useGetter('common', 'theme')
  // const { onLayout, ...layout } = useLayout()

  // useEffect(() => {
  //   const url = playMusicInfo ? playMusicInfo.musicInfo.img : null
  //   if (imgUrl == url) return
  //   setImgUrl(url)
  // // eslint-disable-next-line react-hooks/exhaustive-deps
  // }, [playMusicInfo])

  // const imgWidth = useMemo(() => layout.width * 0.75, [layout.width])
  const handleScrollToActive = (index = lineRef.current.line) => {
    if (index < 0) return
    if (flatListRef.current) {
      // console.log('handleScrollToActive', index)
      const measuredHeight = listHeightRef.current
      const anchorOffset = anchorOffsetRef.current >= 0 ? anchorOffsetRef.current : null
      const viewportHeight = scrollInfoRef.current?.layoutMeasurement.height ?? measuredHeight
      const anchor = anchorOffset ?? viewportHeight * 0.42
      const layoutInfo = listLayoutInfoRef.current
      // Prefer an exact offset computed from measured line heights. This also
      // works for the first line before VirtualizedList has measured a cell for
      // scrollToIndex (where viewPosition alone could leave the list at 0 and
      // expose the whole header spacer as a blank area).
      let target: number | null = null
      if (layoutInfo.spaceHeight > 0 && layoutInfo.lineHeights[index] > 0) {
        let offset = layoutInfo.spaceHeight
        let complete = true
        for (let line = 0; line < index; line++) {
          const height = layoutInfo.lineHeights[line]
          if (!(height > 0)) { complete = false; break }
          offset += height
        }
        if (complete) {
          offset += layoutInfo.lineHeights[index] / 2
          target = Math.max(0, offset - anchor)
        }
      }
      if (target != null) {
        if (motionRef.current && scrollInfoRef.current) {
          try {
            scrollCancelRef.current = scrollTo(flatListRef.current, scrollInfoRef.current, target, 600, () => {
              scrollCancelRef.current = null
            })
          } catch {}
        } else {
          if (scrollCancelRef.current) {
            scrollCancelRef.current()
            scrollCancelRef.current = null
          }
          try {
            flatListRef.current.scrollToOffset({ offset: target, animated: false })
          } catch {}
        }
        return
      }
      const viewPosition = anchorOffset != null && measuredHeight > 0
        ? anchorOffset / measuredHeight
        : 0.42
      if (scrollCancelRef.current) {
        scrollCancelRef.current()
        scrollCancelRef.current = null
      }
      try {
        flatListRef.current.scrollToIndex({
          index,
          animated: motionRef.current,
          viewPosition,
        })
      } catch {}
    }
  }

  const handleScroll = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    scrollInfoRef.current = nativeEvent
    if (isPauseScrollRef.current) {
      playLineRef.current?.updateScrollInfo(nativeEvent)
    }
  }
  const handleScrollBeginDrag = () => {
    isPauseScrollRef.current = true
    playLineRef.current?.setVisible(true)
    if (delayScrollTimeout.current) {
      clearTimeout(delayScrollTimeout.current)
      delayScrollTimeout.current = null
    }
    if (scrollTimoutRef.current) {
      clearTimeout(scrollTimoutRef.current)
      scrollTimoutRef.current = null
    }
    if (scrollCancelRef.current) {
      scrollCancelRef.current()
      scrollCancelRef.current = null
    }
  }

  const onScrollEndDrag = () => {
    if (!isPauseScrollRef.current) return
    if (scrollTimoutRef.current) clearTimeout(scrollTimoutRef.current)
    scrollTimoutRef.current = setTimeout(() => {
      playLineRef.current?.setVisible(false)
      scrollTimoutRef.current = null
      isPauseScrollRef.current = false
      if (!playerState.isPlay) return
      handleScrollToActive()
    }, 3000)
  }


  useEffect(() => {
    return () => {
      if (delayScrollTimeout.current) {
        clearTimeout(delayScrollTimeout.current)
        delayScrollTimeout.current = null
      }
      if (scrollTimoutRef.current) {
        clearTimeout(scrollTimoutRef.current)
        scrollTimoutRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    // linesRef.current = lyricLines
    listLayoutInfoRef.current.lineHeights = []
    lineRef.current.prevLine = 0
    lineRef.current.line = 0
    if (!flatListRef.current) return
    flatListRef.current.scrollToOffset({
      offset: 0,
      animated: false,
    })
    if (!lyricLines.length) return
    playLineRef.current?.updateLyricLines(lyricLines)
    requestAnimationFrame(() => {
      if (isFirstSetLrc.current) {
        isFirstSetLrc.current = false
        setTimeout(() => {
          isPauseScrollRef.current = false
          handleScrollToActive()
        }, 100)
      } else {
        if (delayScrollTimeout.current) clearTimeout(delayScrollTimeout.current)
        delayScrollTimeout.current = setTimeout(() => {
          handleScrollToActive(0)
        }, 100)
      }
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lyricLines])

  useEffect(() => {
    if (line < 0) return
    lineRef.current.prevLine = lineRef.current.line
    lineRef.current.line = line
    if (!flatListRef.current || isPauseScrollRef.current) return

    if (line - lineRef.current.prevLine != 1) {
      handleScrollToActive()
      return
    }

    delayScrollTimeout.current = setTimeout(() => {
      delayScrollTimeout.current = null
      handleScrollToActive()
    }, 600)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [line])

  useEffect(() => {
    requestAnimationFrame(() => {
      playLineRef.current?.updateLayoutInfo(listLayoutInfoRef.current)
      playLineRef.current?.updateLyricLines(lyricLines)
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isShowLyricProgressSetting])

  const handleScrollToIndexFailed: FlatListType['onScrollToIndexFailed'] = (info) => {
    void wait().then(() => {
      handleScrollToActive(info.index)
    })
  }

  const handleLineLayout = useCallback<LineProps['onLayout']>((lineNum, height) => {
    listLayoutInfoRef.current.lineHeights[lineNum] = height
    playLineRef.current?.updateLayoutInfo(listLayoutInfoRef.current)
  }, [])

  const handleSpaceLayout = useCallback(({ nativeEvent }: LayoutChangeEvent) => {
    listLayoutInfoRef.current.spaceHeight = nativeEvent.layout.height
    playLineRef.current?.updateLayoutInfo(listLayoutInfoRef.current)
    requestAnimationFrame(() => {
      if (!isPauseScrollRef.current) handleScrollToActive()
    })
  }, [])

  const handleListLayout = useCallback(({ nativeEvent }: LayoutChangeEvent) => {
    const height = nativeEvent.layout.height
    if (!(height > 0)) return
    listHeightRef.current = height
    anchorOffsetRef.current = getAnchorOffset(height)
    setListHeight(prev => prev === height ? prev : height)
  }, [])

  const handlePlayLine = useCallback((time: number) => {
    playLineRef.current?.setVisible(false)
    global.app_event.setProgress(time)
  }, [])

  const renderItem: FlatListType['renderItem'] = ({ item, index }) => {
    return (
      <LrcLine line={item} lineNum={index} activeLine={line} onLayout={handleLineLayout} />
    )
  }
  const getkey: FlatListType['keyExtractor'] = (item, index) => `${index}${item.text}`

  const anchorOffset = listHeight > 0 ? getAnchorOffset(listHeight) : 0
  // Only the small anchor height is needed above the first line. Keeping the
  // old full-viewport header meant a failed initial scroll exposed a whole
  // screen of blank space; the footer still reserves enough room to scroll the
  // last line up to the anchor.
  const headerSpace = useMemo(() => (
    <View style={[styles.space, { height: anchorOffset }]} onLayout={handleSpaceLayout}></View>
  ), [handleSpaceLayout, anchorOffset])
  const footerSpace = useMemo(() => (
    <View style={[styles.space, { height: Math.max(0, listHeight - anchorOffset) }]}></View>
  ), [listHeight, anchorOffset])

  useEffect(() => {
    if (!(listHeight > 0)) return
    requestAnimationFrame(() => {
      playLineRef.current?.updateLayoutInfo(listLayoutInfoRef.current)
      if (lyricLines.length && !isPauseScrollRef.current) handleScrollToActive()
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listHeight])

  return (
    <>
      {lyricLines.length
        ? (
          <FlatList
            overScrollMode="never"
            bounces={false}
            data={lyricLines}
            renderItem={renderItem}
            keyExtractor={getkey}
            style={styles.container}
            ref={flatListRef}
            onLayout={handleListLayout}
            showsVerticalScrollIndicator={false}
            ListHeaderComponent={headerSpace}
            ListFooterComponent={footerSpace}
            onScrollBeginDrag={handleScrollBeginDrag}
            onScrollEndDrag={onScrollEndDrag}
            fadingEdgeLength={100}
            initialNumToRender={Math.max(line + 10, 10)}
            onScrollToIndexFailed={handleScrollToIndexFailed}
            onScroll={handleScroll}
          />
          )
        : (
          <View className="flex-1 items-center justify-center px-6">
            <Text className="text-center text-muted-foreground">{t('lyric_empty')}</Text>
          </View>
          )}
      { isShowLyricProgressSetting ? <PlayLine ref={playLineRef} onPlayLine={handlePlayLine} anchorOffset={listHeight > 0 ? getAnchorOffset(listHeight) : undefined} /> : null }
    </>
  )
}

const styles = createStyle({
  container: {
    flex: 1,
    paddingLeft: 20,
    paddingRight: 20,
    // backgroundColor: 'rgba(0,0,0,0.1)',
  },
  space: {
    height: 0,
  },
  line: {
    paddingTop: 10,
    paddingBottom: 10,
    // opacity: 0,
  },
  lineText: {
    textAlign: 'center',
    // fontSize: 16,
    // lineHeight: 20,
    // paddingTop: 5,
    // paddingBottom: 5,
    // opacity: 0,
  },
  lineTranslationText: {
    textAlign: 'center',
    // fontSize: 13,
    // lineHeight: 17,
    paddingTop: 5,
    // paddingBottom: 5,
  },
})
