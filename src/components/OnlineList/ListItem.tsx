import { ListRowAction } from '@/components/OnlineList/ListPresentation'
import { Badge } from '@/components/ui/badge'
import { Button, type ButtonRef } from '@/components/ui/button'
import { Row } from '@/components/ui/row'
import { Text } from '@/components/ui/text'
import { memo, useRef } from 'react'
import { View } from 'react-native'
import { useI18n } from '@/lang'
import { scaleSizeH } from '@/utils/pixelRatio'
import { LIST_ITEM_HEIGHT } from '@/config/constant'
import { type RowInfo } from '@/utils/tools'
import SongRowArtwork from './SongRowArtwork'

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

export default memo(({ item, index, showSource, onPress, onLongPress, onShowMenu, selectedItems, rowInfo, isShowAlbumName, isShowInterval }: {
  item: LX.Music.MusicInfoOnline
  index: number
  showSource?: boolean
  onPress: (item: LX.Music.MusicInfoOnline, index: number) => void
  onLongPress: (item: LX.Music.MusicInfoOnline, index: number) => void
  onShowMenu: (item: LX.Music.MusicInfoOnline, index: number, position: { x: number, y: number, w: number, h: number }) => void
  selectedItems: ReadonlySet<LX.Music.MusicInfoOnline>
  rowInfo: RowInfo
  isShowAlbumName: boolean
  isShowInterval: boolean
}) => {
  // 在渲染时计算，确保字体缩放设置已生效，避免与其他列表行高不一致
  const itemHeight = scaleSizeH(LIST_ITEM_HEIGHT)

  const isSelected = selectedItems.has(item)

  const moreButtonRef = useRef<ButtonRef>(null)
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
    <Row className="flex-row items-center" selected={isSelected} style={{ width: rowInfo.rowWidth, height: itemHeight }}>
      <Button variant="plain" className="h-full min-w-0 flex-1 flex-row items-center gap-2 pr-2" accessibilityState={{ selected: isSelected }} onPress={() => { onPress(item, index) }} onLongPress={() => { onLongPress(item, index) }}>
        <SongRowArtwork item={item} />
        <View className="min-w-0 flex-1 gap-0.5">
          <Text size={14} className="font-semibold" numberOfLines={1}>{item.name}</Text>
          <View className="flex-row items-center gap-1.5">
            {qualityTag ? <Badge>{qualityTag}</Badge> : null}
            {showSource ? <Badge>{item.source}</Badge> : null}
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
    prevProps.showSource === nextProps.showSource &&
    prevProps.isShowAlbumName === nextProps.isShowAlbumName &&
    prevProps.isShowInterval === nextProps.isShowInterval &&
    nextProps.selectedItems.has(nextProps.item) == prevProps.selectedItems.has(nextProps.item)
  )
})
