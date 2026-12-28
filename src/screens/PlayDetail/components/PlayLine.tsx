import { forwardRef, useImperativeHandle, useRef, useState } from 'react'
import { type NativeScrollEvent, type NativeSyntheticEvent, View, Animated } from 'react-native'
import { Text } from '@/components/ui/text'
import PlayerIconButton from './PlayerIconButton'
import { useI18n } from '@/lang'
import { createStyle } from '@/utils/tools'
import { type Lines } from 'lrc-file-parser'
import { formatPlayTime2 } from '@/utils'


export interface PlayLineType {
  updateScrollInfo: (scrollInfo: NativeSyntheticEvent<NativeScrollEvent>['nativeEvent'] | null) => void
  updateLayoutInfo: (listLayoutInfo: { spaceHeight: number, lineHeights: number[] }) => void
  updateLyricLines: (lyricLines: Lines) => void
  setVisible: (visible: boolean) => void
}

export interface PlayLineProps {
  onPlayLine: (time: number) => void
  /** Pixel offset of the active lyric line from the top of the lyric viewport. */
  anchorOffset?: number
}

const ANIMATION_DURATION = 300

export default forwardRef<PlayLineType, PlayLineProps>(({ onPlayLine, anchorOffset }, ref) => {
  const t = useI18n()
  const [scrollInfo, setScrollInfo] = useState<NativeSyntheticEvent<NativeScrollEvent>['nativeEvent'] | null>(null)
  const [listLayoutInfo, setListLayoutInfo] = useState<{ spaceHeight: number, lineHeights: number[] }>({ spaceHeight: 0, lineHeights: [] })
  const [lyricLines, setLyricLines] = useState<Lines>([])
  const [visible, setVisible] = useState(false)
  const opsAnim = useRef<Animated.Value>(
    new Animated.Value(0),
  ).current

  const setShow = (visible: boolean) => {
    Animated.timing(opsAnim, {
      toValue: visible ? 1 : 0,
      duration: ANIMATION_DURATION,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished && !visible) setVisible(false)
    })
  }

  useImperativeHandle(ref, () => ({
    updateScrollInfo(scrollInfo) {
      setScrollInfo(scrollInfo)
    },
    updateLayoutInfo(listLayoutInfo) {
      // 传入的是被原地修改的 ref 对象，必须复制一份新对象，否则 setState 会被判等跳过
      setListLayoutInfo({ spaceHeight: listLayoutInfo.spaceHeight, lineHeights: [...listLayoutInfo.lineHeights] })
    },
    updateLyricLines(lyricLines) {
      setLyricLines(lyricLines)
    },
    setVisible(visible) {
      if (visible) {
        setVisible(true)
      }
      requestAnimationFrame(() => {
        setShow(visible)
      })
    },
  }))

  const handlePlayLine = () => {
    onPlayLine(time / 1000)
  }

  if (!scrollInfo || !visible) return null
  const offset = scrollInfo.contentOffset.y + (anchorOffset ?? scrollInfo.layoutMeasurement.height * 0.5)
  let lineOffset = listLayoutInfo.spaceHeight
  let targetLineNum = -1
  for (let line = 0; line < listLayoutInfo.lineHeights.length; line++) {
    // Lines that have not been laid out yet have no height; treat them as zero
    // instead of turning the accumulated offset into NaN.
    lineOffset += listLayoutInfo.lineHeights[line] ?? 0
    if (lineOffset < offset) continue
    targetLineNum = line
    break
  }
  if (targetLineNum == -1) targetLineNum = listLayoutInfo.lineHeights.length - 1
  const lineNum = Math.min(Math.max(targetLineNum, 0), lyricLines.length - 1)
  const time = lyricLines[lineNum]?.time ?? 0
  const timeLabel = formatPlayTime2(time / 1000)
  return (
    <Animated.View pointerEvents="box-none" style={{ ...styles.playLine, ...(anchorOffset != null ? { top: anchorOffset } : null), opacity: opsAnim }}>
      <Text className="px-1 text-xs tabular-nums" style={styles.label}>{timeLabel}</Text>
      <View pointerEvents="box-none" style={styles.lineContent}>
        <View pointerEvents="none" className="ml-[30px] flex-1 border-b border-dashed border-border" />
        <PlayerIconButton icon="play" label={t('play')} size={16} onPress={handlePlayLine} />
      </View>
    </Animated.View>
  )
})

const styles = createStyle({
  playLine: {
    position: 'absolute',
    width: '100%',
    top: '40%',
    left: 0,
    height: 34,
    marginTop: -17,
  },
  label: {
    position: 'absolute',
    right: 45,
    bottom: 20,
  },
  lineContent: {
    width: '100%',
    height: '100%',
    paddingRight: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
})
