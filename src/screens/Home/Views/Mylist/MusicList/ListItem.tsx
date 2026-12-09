import { ListBadge, ListIcon, ListRowAction, ListText } from '@/components/OnlineList/ListPresentation'
import { memo, useRef, type ComponentRef } from 'react'
import { View, Pressable, type TouchableOpacity } from 'react-native'
import { LIST_ITEM_HEIGHT } from '@/config/constant'
import { type RowInfo } from '@/utils/tools'
import { useAssertApiSupport } from '@/store/common/hook'
import { scaleSizeH } from '@/utils/pixelRatio'

export default memo(({ item, index, activeIndex, onPress, onShowMenu, onLongPress, selectedList, rowInfo, isShowAlbumName, isShowInterval }: {
  item: LX.Music.MusicInfo
  index: number
  activeIndex: number
  onPress: (item: LX.Music.MusicInfo, index: number) => void
  onLongPress: (item: LX.Music.MusicInfo, index: number) => void
  onShowMenu: (item: LX.Music.MusicInfo, index: number, position: { x: number, y: number, w: number, h: number }) => void
  selectedList: LX.Music.MusicInfo[]
  rowInfo: RowInfo
  isShowAlbumName: boolean
  isShowInterval: boolean
}) => {
  // 在渲染时计算，确保字体缩放设置已生效，避免与其他列表行高不一致
  const itemHeight = scaleSizeH(LIST_ITEM_HEIGHT)

  const isSelected = selectedList.includes(item)
  // console.log(item.name, selectedList, selectedList.includes(item))
  const isSupported = useAssertApiSupport(item.source)
  const moreButtonRef = useRef<ComponentRef<typeof TouchableOpacity>>(null)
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
    <View className={`flex-row items-center border-b border-border/20 ${isSelected || active ? 'bg-foreground/10' : ''}`} style={{ width: rowInfo.rowWidth, height: itemHeight, opacity: isSupported ? 1 : 0.5 }}>
      <Pressable className="h-full min-w-0 flex-1 flex-row items-center gap-2 pr-2 active:bg-foreground/10" accessibilityRole="button" accessibilityState={{ selected: isSelected }} onPress={() => { onPress(item, index) }} onLongPress={() => { onLongPress(item, index) }}>
        <View className="w-10 items-center">
          {active ? <ListIcon name="play-outline" size={16} /> : <ListText className="tabular-nums text-muted-foreground/70" size={12}>{index + 1}</ListText>}
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <ListText className="font-semibold" numberOfLines={1}>{item.name}</ListText>
          <View className="flex-row items-center gap-1.5">
            <ListBadge>{item.source.toUpperCase()}</ListBadge>
            <ListText className="shrink text-muted-foreground/75" size={12} numberOfLines={1}>{singer}</ListText>
          </View>
        </View>
        {isShowInterval ? <ListText className="tabular-nums text-muted-foreground/75" size={12} numberOfLines={1}>{item.interval}</ListText> : null}
      </Pressable>
      <ListRowAction onPress={handleShowMenu} ref={moreButtonRef} />
    </View>
  )
}, (prevProps, nextProps) => {
  return !!(prevProps.item === nextProps.item &&
    prevProps.index === nextProps.index &&
    prevProps.isShowAlbumName === nextProps.isShowAlbumName &&
    prevProps.isShowInterval === nextProps.isShowInterval &&
    prevProps.activeIndex != nextProps.index &&
    nextProps.activeIndex != nextProps.index &&
    nextProps.selectedList.includes(nextProps.item) == prevProps.selectedList.includes(nextProps.item)
  )
})
