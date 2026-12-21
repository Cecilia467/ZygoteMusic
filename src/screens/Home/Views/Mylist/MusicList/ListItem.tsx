import { ListRowAction } from '@/components/OnlineList/ListPresentation'
import { Badge } from '@/components/ui/badge'
import { Button, type ButtonRef } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { Row } from '@/components/ui/row'
import SongRowArtwork from '@/components/OnlineList/SongRowArtwork'
import { memo, useRef } from 'react'
import { View } from 'react-native'
import { LIST_ITEM_HEIGHT } from '@/config/constant'
import { type RowInfo } from '@/utils/tools'
import { useAssertApiSupport } from '@/store/common/hook'
import { scaleSizeH } from '@/utils/pixelRatio'

export default memo(({ item, index, activeIndex, onPress, onShowMenu, onLongPress, selectedItems, rowInfo, isShowAlbumName, isShowInterval }: {
  item: LX.Music.MusicInfo
  index: number
  activeIndex: number
  onPress: (item: LX.Music.MusicInfo, index: number) => void
  onLongPress: (item: LX.Music.MusicInfo, index: number) => void
  onShowMenu: (item: LX.Music.MusicInfo, index: number, position: { x: number, y: number, w: number, h: number }) => void
  selectedItems: ReadonlySet<LX.Music.MusicInfo>
  rowInfo: RowInfo
  isShowAlbumName: boolean
  isShowInterval: boolean
}) => {
  // 在渲染时计算，确保字体缩放设置已生效，避免与其他列表行高不一致
  const itemHeight = scaleSizeH(LIST_ITEM_HEIGHT)

  const isSelected = selectedItems.has(item)
  const isSupported = useAssertApiSupport(item.source)
  const moreButtonRef = useRef<ButtonRef>(null)
  const handleShowMenu = () => {
    if (moreButtonRef.current?.measure) {
      moreButtonRef.current.measure((fx, fy, width, height, px, py) => {
        // console.log(fx, fy, width, height, px, py)
        onShowMenu(item, index, { x: Math.ceil(px), y: Math.ceil(py), w: Math.ceil(width), h: Math.ceil(height) })
      })
    }
  }
  const active = activeIndex == index

  const singer = `${item.singer}${isShowAlbumName && item.meta.albumName ? ` · ${item.meta.albumName}` : ''}`

  return (
    <Row className="flex-row items-center" selected={isSelected || active} style={{ width: rowInfo.rowWidth, height: itemHeight, opacity: isSupported ? 1 : 0.5 }}>
      <Button variant="plain" className="h-full min-w-0 flex-1 flex-row items-center gap-2 pr-2" accessibilityState={{ selected: isSelected }} onPress={() => { onPress(item, index) }} onLongPress={() => { onLongPress(item, index) }}>
        <SongRowArtwork item={item} isPlaying={active} />
        <View className="min-w-0 flex-1 gap-0.5">
          <Text className="font-semibold" size={14} numberOfLines={1}>{item.name}</Text>
          <View className="flex-row items-center gap-1.5">
            <Badge>{item.source.toUpperCase()}</Badge>
            <Text className="shrink text-muted-foreground/75" size={12} numberOfLines={1}>{singer}</Text>
          </View>
        </View>
        {isShowInterval ? <Text className="tabular-nums text-muted-foreground/75" size={12} numberOfLines={1}>{item.interval}</Text> : null}
      </Button>
      <ListRowAction onPress={handleShowMenu} ref={moreButtonRef} />
    </Row>
  )
}, (prevProps, nextProps) => {
  return !!(prevProps.item === nextProps.item &&
    prevProps.index === nextProps.index &&
    prevProps.isShowAlbumName === nextProps.isShowAlbumName &&
    prevProps.isShowInterval === nextProps.isShowInterval &&
    prevProps.activeIndex != nextProps.index &&
    nextProps.activeIndex != nextProps.index &&
    nextProps.selectedItems.has(nextProps.item) == prevProps.selectedItems.has(nextProps.item)
  )
})
