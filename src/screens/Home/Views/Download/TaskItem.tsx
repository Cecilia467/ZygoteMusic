import { ListRowAction } from '@/components/OnlineList/ListPresentation'
import { Badge } from '@/components/ui/badge'
import { Text } from '@/components/ui/text'
import { Button, type ButtonRef } from '@/components/ui/button'
import { Row } from '@/components/ui/row'
import SongRowArtwork from '@/components/OnlineList/SongRowArtwork'
import { useRef } from 'react'
import { View, type DimensionValue } from 'react-native'

import { sizeFormate } from '@/utils/common'
import { getMenuPosition } from '@/utils/tools'
import { scaleSizeH } from '@/utils/pixelRatio'
import { LIST_ITEM_HEIGHT } from '@/config/constant'
import type { Position } from '@/components/common/Menu'
import { useTheme } from '@/store/theme/hook'

interface Props {
  item: LX.Download.ListItem
  isPlaying: boolean
  onPlay: (item: LX.Download.ListItem) => void
  onShowMenu: (item: LX.Download.ListItem, position: Position) => void
}

export default ({ item, isPlaying, onPlay, onShowMenu }: Props) => {
  // 在渲染时计算，确保与搜索结果、歌单等列表行高一致
  const itemHeight = scaleSizeH(LIST_ITEM_HEIGHT)
  const theme = useTheme()

  const musicInfo = item.metadata.musicInfo
  const isComplate = item.status == 'completed' || item.isComplate
  const progressWidth = `${Math.max(0, Math.min(100, item.progress))}%` as DimensionValue
  const progressText = isComplate
    ? (item.total > 0 ? sizeFormate(item.total) : `${Math.round(item.progress)}%`)
    : `${item.progress.toFixed(item.progress == 100 ? 0 : 2)}%`

  const moreButtonRef = useRef<ButtonRef>(null)
  const handleShowMenu = (event?: any) => {
    onShowMenu(item, getMenuPosition(event, moreButtonRef))
  }

  const contentClass = 'h-full min-w-0 flex-1 flex-row items-center gap-2 pr-2'
  const content = (
    <>
      <SongRowArtwork item={musicInfo} visibilityKey={item.id} isPlaying={isPlaying} />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text size={theme['s-list-title']} style={{ fontWeight: String(theme['w-list-title']) as any }} numberOfLines={1}>{musicInfo.name}</Text>
        <View className="flex-row items-center gap-1.5">
          <Badge>{item.metadata.quality.toUpperCase()}</Badge>
          <Text className="shrink" color={theme['c-font-label']} size={theme['s-list-meta']} numberOfLines={1}>
            <Text size={theme['s-list-meta']} className="font-semibold">{item.statusText}</Text>
            {item.speed ? ` · ${item.speed}` : ''}
            {musicInfo.singer ? ` · ${musicInfo.singer}` : ''}
          </Text>
        </View>
      </View>
      <Text className="tabular-nums" color={theme['c-font-label']} size={theme['s-list-meta']} numberOfLines={1}>{progressText}</Text>
    </>
  )

  return (
    <Row className="flex-row items-center" selected={isPlaying} style={{ height: itemHeight }}>
      {isComplate
        ? <Button variant="plain" className={contentClass} onPress={() => { onPlay(item) }}>{content}</Button>
        : <View className={contentClass}>{content}</View>}
      <ListRowAction onPress={handleShowMenu} ref={moreButtonRef} />
      {!isComplate ? (
        <View pointerEvents="none" className="absolute inset-x-0 bottom-0 h-0.5" style={{ backgroundColor: theme['c-progress-track'] }}>
          <View className="h-full" style={{ width: progressWidth, backgroundColor: theme['c-progress-active'] }} />
        </View>
      ) : null}
    </Row>
  )
}
