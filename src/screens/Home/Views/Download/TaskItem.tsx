import { ListBadge, ListIcon, ListRowAction, ListText } from '@/components/OnlineList/ListPresentation'
import { useRef, type ComponentRef } from 'react'
import { Pressable, View, type DimensionValue, type TouchableOpacity } from 'react-native'

import { sizeFormate } from '@/utils/common'
import { scaleSizeH } from '@/utils/pixelRatio'
import { LIST_ITEM_HEIGHT } from '@/config/constant'
import type { Position } from '@/components/common/Menu'

interface Props {
  item: LX.Download.ListItem
  index: number
  isPlaying: boolean
  onPlay: (item: LX.Download.ListItem) => void
  onShowMenu: (item: LX.Download.ListItem, position: Position) => void
}

export default ({ item, index, isPlaying, onPlay, onShowMenu }: Props) => {
  // 在渲染时计算，确保与搜索结果、歌单等列表行高一致
  const itemHeight = scaleSizeH(LIST_ITEM_HEIGHT)

  const musicInfo = item.metadata.musicInfo
  const isComplate = item.status == 'completed' || item.isComplate
  const progressWidth = `${Math.max(0, Math.min(100, item.progress))}%` as DimensionValue
  const progressText = isComplate
    ? (item.total > 0 ? sizeFormate(item.total) : `${Math.round(item.progress)}%`)
    : `${item.progress.toFixed(item.progress == 100 ? 0 : 2)}%`

  const moreButtonRef = useRef<ComponentRef<typeof TouchableOpacity>>(null)
  const handleShowMenu = () => {
    if (moreButtonRef.current?.measure) {
      moreButtonRef.current.measure((fx, fy, width, height, px, py) => {
        onShowMenu(item, { x: Math.ceil(px), y: Math.ceil(py), w: Math.ceil(width), h: Math.ceil(height) })
      })
    }
  }

  const handleMainPress = () => {
    if (isComplate) onPlay(item)
  }

  return (
    <View className={`flex-row items-center border-b border-border/20 ${isPlaying ? 'bg-foreground/10' : ''}`} style={{ height: itemHeight }}>
      <Pressable className="h-full min-w-0 flex-1 flex-row items-center gap-2 pr-2" accessibilityRole={isComplate ? 'button' : undefined} disabled={!isComplate} onPress={handleMainPress}>
        <View className="w-10 items-center">
          {isPlaying ? <ListIcon name="play-outline" size={16} /> : <ListText className="tabular-nums text-muted-foreground/70" size={12}>{index + 1}</ListText>}
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <ListText className="font-semibold" numberOfLines={1}>{musicInfo.name}</ListText>
          <View className="flex-row items-center gap-1.5">
            <ListBadge>{item.metadata.quality.toUpperCase()}</ListBadge>
            <ListText className="shrink text-muted-foreground/75" size={12} numberOfLines={1}>
              <ListText size={12} className="font-semibold">{item.statusText}</ListText>
              {item.speed ? ` · ${item.speed}` : ''}
              {musicInfo.singer ? ` · ${musicInfo.singer}` : ''}
            </ListText>
          </View>
        </View>
        <ListText className="tabular-nums text-muted-foreground/75" size={12} numberOfLines={1}>{progressText}</ListText>
      </Pressable>
      <ListRowAction onPress={handleShowMenu} ref={moreButtonRef} />
      {!isComplate ? (
        <View pointerEvents="none" className="absolute inset-x-0 bottom-0 h-0.5 bg-foreground/15">
          <View className="h-full bg-foreground" style={{ width: progressWidth }} />
        </View>
      ) : null}
    </View>
  )
}
