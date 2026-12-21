import { Badge } from '@/components/ui/badge'
import { Text } from '@/components/ui/text'
import { Icon } from '@/components/ui/icon'
import { Row } from '@/components/ui/row'
import { Button } from '@/components/ui/button'
import { memo } from 'react'
import { View } from 'react-native'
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
    <Row style={{ height: itemHeight }}>
      <Button variant="plain" className="flex-1 flex-row items-center gap-2 pr-3" onPress={handlePress}>
        <Text className="w-10 text-center tabular-nums text-muted-foreground/70" size={12}>{index + 1}</Text>
        <View className="min-w-0 flex-1 gap-0.5">
          <Text size={14} className="font-semibold" numberOfLines={1}>{item.name}</Text>
          <View className="flex-row items-center gap-1.5">
            {showSource ? <Badge>{item.source}</Badge> : null}
            <Text className="shrink text-muted-foreground/75" size={12} numberOfLines={1}>
              {item.author}{item.play_count ? ` · ${item.play_count}` : ''}
            </Text>
          </View>
        </View>
        <Icon name="chevron-right" size={16} />
      </Button>
    </Row>
  )
})
