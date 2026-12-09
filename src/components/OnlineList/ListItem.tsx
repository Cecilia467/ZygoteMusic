import { ListBadge, ListRowAction, ListText } from '@/components/OnlineList/ListPresentation'
import { memo, useRef, type ComponentRef } from 'react'
import { View, Pressable, type TouchableOpacity } from 'react-native'
import { useI18n } from '@/lang'
import { scaleSizeH } from '@/utils/pixelRatio'
import { LIST_ITEM_HEIGHT } from '@/config/constant'
import { type RowInfo } from '@/utils/tools'

const useQualityTag = (musicInfo: LX.Music.MusicInfoOnline) => {
  const t = useI18n()
  if (musicInfo.meta._qualitys.flac24bit) {
    return t('quality_lossless_24bit')
  }
  if (musicInfo.meta._qualitys.flac ?? musicInfo.meta._qualitys.ape) {
    return t('quality_lossless')
  } else if (musicInfo.meta._qualitys['320k']) {
    return t('quality_high_quality')
  }

  return null
}

export default memo(({ item, index, showSource, onPress, onLongPress, onShowMenu, selectedList, rowInfo, isShowAlbumName, isShowInterval }: {
  item: LX.Music.MusicInfoOnline
  index: number
  showSource?: boolean
  onPress: (item: LX.Music.MusicInfoOnline, index: number) => void
  onLongPress: (item: LX.Music.MusicInfoOnline, index: number) => void
  onShowMenu: (item: LX.Music.MusicInfoOnline, index: number, position: { x: number, y: number, w: number, h: number }) => void
  selectedList: LX.Music.MusicInfoOnline[]
  rowInfo: RowInfo
  isShowAlbumName: boolean
  isShowInterval: boolean
}) => {
  // 在渲染时计算，确保字体缩放设置已生效，避免与其他列表行高不一致
  const itemHeight = scaleSizeH(LIST_ITEM_HEIGHT)

  const isSelected = selectedList.includes(item)

  const moreButtonRef = useRef<ComponentRef<typeof TouchableOpacity>>(null)
  const handleShowMenu = () => {
    if (moreButtonRef.current?.measure) {
      moreButtonRef.current.measure((fx, fy, width, height, px, py) => {
        // console.log(fx, fy, width, height, px, py)
        onShowMenu(item, index, { x: Math.ceil(px), y: Math.ceil(py), w: Math.ceil(width), h: Math.ceil(height) })
      })
    }
  }
  const qualityTag = useQualityTag(item)

  const singer = `${item.singer}${isShowAlbumName && item.meta.albumName ? ` · ${item.meta.albumName}` : ''}`

  return (
    <View className={`flex-row items-center border-b border-border/20 ${isSelected ? 'bg-foreground/10' : ''}`} style={{ width: rowInfo.rowWidth, height: itemHeight }}>
      <Pressable className="h-full min-w-0 flex-1 flex-row items-center gap-2 pr-2 active:bg-foreground/10" accessibilityRole="button" accessibilityState={{ selected: isSelected }} onPress={() => { onPress(item, index) }} onLongPress={() => { onLongPress(item, index) }}>
        <View className="ml-3 h-9 w-9 items-center justify-center bg-secondary">
          <ListText className="text-center tabular-nums text-muted-foreground" size={10}>{String(index + 1).padStart(2, '0')}</ListText>
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <ListText className="font-semibold" numberOfLines={1}>{item.name}</ListText>
          <View className="flex-row items-center gap-1.5">
            {qualityTag ? <ListBadge>{qualityTag}</ListBadge> : null}
            {showSource ? <ListBadge>{item.source}</ListBadge> : null}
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
    prevProps.showSource === nextProps.showSource &&
    prevProps.isShowAlbumName === nextProps.isShowAlbumName &&
    prevProps.isShowInterval === nextProps.isShowInterval &&
    nextProps.selectedList.includes(nextProps.item) == prevProps.selectedList.includes(nextProps.item)
  )
})
