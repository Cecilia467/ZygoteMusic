import { memo, useMemo, useEffect, useRef, useCallback, useState } from 'react'
import { View, FlatList, type FlatListProps, type LayoutChangeEvent, type NativeSyntheticEvent, type NativeScrollEvent } from 'react-native'
import { type Line, useLrcPlay, useLrcSet } from '@/plugins/lyric'
import { createStyle } from '@/utils/tools'
import usePlayerMotion from '@/components/player/usePlayerMotion'
import { useSettingValue } from '@/store/setting/hook'
import LyricText from '../components/LyricText'
import { setSpText } from '@/utils/pixelRatio'
import playerState from '@/store/player/state'
import { scrollTo } from '@/utils/scroll'
import PlayLine, { type PlayLineType } from '../components/PlayLine'
import { Text } from '@/components/ui/text'
import { useI18n } from '@/lang'
import { usePlayMusicInfo } from '@/store/player/hook'

type FlatListType = FlatListProps<Line>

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
// The active line is centered at 50% of the lyric viewport. Half a viewport of
// header and footer space is required so the first and last lines can reach the
// center anchor; the old full-viewport header was a layout bug, not centering.
const getAnchorOffset = (listHeight: number) => listHeight * 0.5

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
  const firstSetTimeoutRef = useRef<NodeJS.Timeout | null>(null)
  const lineRef = useRef({ line: 0, prevLine: 0 })
  const isFirstSetLrc = useRef(true)
  const scrollInfoRef = useRef<NativeSyntheticEvent<NativeScrollEvent>['nativeEvent'] | null>(null)
  const listLayoutInfoRef = useRef<{ spaceHeight: number, lineHeights: number[] }>({ spaceHeight: 0, lineHeights: [] })
  const scrollCancelRef = useRef<(() => void) | null>(null)
  // scrollToIndex 对未测量行会同步失败；记录同一 index 的连续重试次数，避免无限空转
  const scrollRetryRef = useRef({ index: -1, count: 0 })
  const [listHeight, setListHeight] = useState(0)
  const listHeightRef = useRef(0)
  const anchorOffsetRef = useRef(-1)
  const isShowLyricProgressSetting = useSettingValue('playDetail.isShowLyricProgressSetting')
  const playMusicInfo = usePlayMusicInfo()
  const currentMusic = playMusicInfo?.musicInfo
  const biliMusic = currentMusic
    ? ('progress' in currentMusic ? currentMusic.metadata.musicInfo : currentMusic)
    : null
  const biliDesc = biliMusic?.source === 'bili' ? (biliMusic.meta.desc ?? '') : ''

  const handleScrollToActive = (index = lineRef.current.line) => {
    if (index < 0) return
    if (flatListRef.current) {
      const measuredHeight = listHeightRef.current
      const anchorOffset = anchorOffsetRef.current >= 0 ? anchorOffsetRef.current : null
      const viewportHeight = scrollInfoRef.current?.layoutMeasurement.height ?? measuredHeight
      const anchor = anchorOffset ?? viewportHeight * 0.5
      const layoutInfo = listLayoutInfoRef.current
      const headerHeight = layoutInfo.spaceHeight > 0 ? layoutInfo.spaceHeight : anchor
      // Prefer an exact offset computed from measured line heights. The active
      // line's center lands on the anchor; for early lines the target clamps to
      // the header's natural position instead of scrolling past the start.
      let target: number | null = null
      const currentHeight = layoutInfo.lineHeights[index]
      if (currentHeight > 0) {
        let offset = headerHeight
        let complete = true
        for (let line = 0; line < index; line++) {
          const height = layoutInfo.lineHeights[line]
          if (!(height > 0)) { complete = false; break }
          offset += height
        }
        if (complete) {
          offset += currentHeight / 2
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
        : 0.5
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
    if (firstSetTimeoutRef.current) {
      clearTimeout(firstSetTimeoutRef.current)
      firstSetTimeoutRef.current = null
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
      if (firstSetTimeoutRef.current) {
        clearTimeout(firstSetTimeoutRef.current)
        firstSetTimeoutRef.current = null
      }
      if (scrollCancelRef.current) {
        scrollCancelRef.current()
        scrollCancelRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    listLayoutInfoRef.current.lineHeights = []
    if (firstSetTimeoutRef.current) {
      clearTimeout(firstSetTimeoutRef.current)
      firstSetTimeoutRef.current = null
    }
    // 无歌词时也要清空 PlayLine 里残留的旧歌词行并隐藏进度线，避免切到无歌词歌曲后仍显示上一首歌词
    playLineRef.current?.updateLyricLines(lyricLines)
    if (!flatListRef.current) return
    scrollRetryRef.current = { index: -1, count: 0 }
    if (!lyricLines.length) {
      playLineRef.current?.setVisible(false)
      // 歌词被清空（切歌）：回到顶部；重新加载的歌词会再触发本 effect 并按当前行定位
      flatListRef.current.scrollToOffset({
        offset: 0,
        animated: false,
      })
      return
    }
    requestAnimationFrame(() => {
      if (isFirstSetLrc.current) {
        isFirstSetLrc.current = false
        firstSetTimeoutRef.current = setTimeout(() => {
          firstSetTimeoutRef.current = null
          isPauseScrollRef.current = false
          handleScrollToActive()
        }, 100)
      } else {
        if (delayScrollTimeout.current) clearTimeout(delayScrollTimeout.current)
        delayScrollTimeout.current = setTimeout(() => {
          delayScrollTimeout.current = null
          // 歌词行数组变化（翻译/罗马音切换、重新拉取）时保持当前行，不要跳回第一行
          if (!isPauseScrollRef.current) handleScrollToActive()
        }, 100)
      }
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lyricLines])

  useEffect(() => {
    if (line < 0) return
    lineRef.current.prevLine = lineRef.current.line
    lineRef.current.line = line
    scrollRetryRef.current = { index: -1, count: 0 }
    if (!flatListRef.current || isPauseScrollRef.current) return

    if (line - lineRef.current.prevLine != 1) {
      handleScrollToActive()
      return
    }

    // 旧定时器必须先取消：否则连续换行时只有最后一个可被取消，旧定时器可能在用户拖动时自动滚动
    if (delayScrollTimeout.current) clearTimeout(delayScrollTimeout.current)
    delayScrollTimeout.current = setTimeout(() => {
      delayScrollTimeout.current = null
      if (!isPauseScrollRef.current) handleScrollToActive()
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
    if (scrollRetryRef.current.index !== info.index) scrollRetryRef.current = { index: info.index, count: 0 }
    scrollRetryRef.current.count++
    // VirtualizedList 对未测量 index 只回调失败、不滚动；先按平均行高滚到附近让目标行被渲染测量
    try {
      flatListRef.current?.scrollToOffset({ offset: Math.max(0, info.averageItemLength * info.index), animated: false })
    } catch {}
    if (scrollRetryRef.current.count > 8) return
    void wait().then(() => {
      if (scrollRetryRef.current.index !== info.index) return
      handleScrollToActive(info.index)
    })
  }

  const handleLineLayout = useCallback<LineProps['onLayout']>((lineNum, height) => {
    listLayoutInfoRef.current.lineHeights[lineNum] = height
    playLineRef.current?.updateLayoutInfo(listLayoutInfoRef.current)
  }, [])

  const handleListLayout = useCallback(({ nativeEvent }: LayoutChangeEvent) => {
    const height = nativeEvent.layout.height
    if (!(height > 0)) return
    const anchor = getAnchorOffset(height)
    listHeightRef.current = height
    anchorOffsetRef.current = anchor
    listLayoutInfoRef.current.spaceHeight = anchor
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
  // Symmetric half-viewport spacers let both the first and the last line reach
  // the center anchor, so the active line is always centered in the viewport.
  const headerSpace = useMemo(() => (
    <View style={[styles.space, { height: anchorOffset }]}></View>
  ), [anchorOffset])
  const footerSpace = useMemo(() => (
    <View style={[styles.space, { height: anchorOffset }]}></View>
  ), [anchorOffset])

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
            <Text className="text-center text-muted-foreground">{biliMusic?.source === 'bili' ? t('bili_no_subtitle') : t('lyric_empty')}</Text>
            {biliDesc ? <Text className="mt-4 text-center text-xs leading-5 text-muted-foreground" numberOfLines={8}>{biliDesc}</Text> : null}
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
  },
  space: {
    height: 0,
  },
  line: {
    paddingTop: 10,
    paddingBottom: 10,
  },
  lineText: {
    textAlign: 'center',
  },
  lineTranslationText: {
    textAlign: 'center',
    paddingTop: 5,
  },
})
