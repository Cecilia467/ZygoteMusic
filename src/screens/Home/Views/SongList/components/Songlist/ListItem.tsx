import { ListBadge, ListText, ListIcon } from '@/components/OnlineList/ListPresentation'
import { memo } from 'react'
import { View, Pressable } from 'react-native'
import { type ListInfoItem } from '@/store/songlist/state'
import { scaleSizeH } from '@/utils/pixelRatio'
import { LIST_ITEM_HEIGHT } from '@/config/constant'

export default memo(({ item, index, showSource, onPress }: {
  item: ListInfoItem
  index: number
  showSource: boolean
  onPress: (item: ListInfoItem, index: number) => void
}) => {
  // 在渲染时计算，确保与其他列表行高一致
  const itemHeight = scaleSizeH(LIST_ITEM_HEIGHT)
  const handlePress = () => {
    onPress(item, index)
  }

  return (
    <Pressable accessibilityRole="button" className="flex-row items-center gap-2 border-b border-border/20 pr-3 active:bg-foreground/10" style={{ height: itemHeight }} onPress={handlePress}>
      <ListText className="w-10 text-center tabular-nums text-muted-foreground/70" size={12}>{index + 1}</ListText>
      <View className="min-w-0 flex-1 gap-0.5">
        <ListText className="font-semibold" numberOfLines={1}>{item.name}</ListText>
        <View className="flex-row items-center gap-1.5">
          {showSource ? <ListBadge>{item.source}</ListBadge> : null}
          <ListText className="shrink text-muted-foreground/75" size={12} numberOfLines={1}>
            {item.author}{item.play_count ? ` · ${item.play_count}` : ''}
          </ListText>
        </View>
      </View>
      <ListIcon name="chevron-right" size={16} />
    </Pressable>
  )
})
