import { memo } from 'react'
import { View, TouchableOpacity } from 'react-native'
import { createStyle } from '@/utils/tools'
import { type ListInfoItem } from '@/store/songlist/state'
import Text from '@/components/common/Text'
import Badge from '@/components/common/Badge'
import { scaleSizeH } from '@/utils/pixelRatio'
import { useTheme } from '@/store/theme/hook'
import { LIST_ITEM_HEIGHT } from '@/config/constant'

export default memo(({ item, index, showSource, onPress }: {
  item: ListInfoItem
  index: number
  showSource: boolean
  onPress: (item: ListInfoItem, index: number) => void
}) => {
  const theme = useTheme()
  // 在渲染时计算，确保与其他列表行高一致
  const itemHeight = scaleSizeH(LIST_ITEM_HEIGHT)
  const handlePress = () => {
    onPress(item, index)
  }

  return (
    <View style={{ ...styles.listItem, height: itemHeight, borderBottomColor: theme['c-border-background'] }}>
      <TouchableOpacity style={styles.listItemLeft} onPress={handlePress} activeOpacity={0.5}>
        <Text style={styles.sn} size={12} color={theme['c-font-label']}>{index + 1}</Text>
        <View style={styles.itemInfo}>
          <Text size={14} numberOfLines={1}>{item.name}</Text>
          <View style={styles.listItemSingle}>
            { showSource ? <Badge type="tertiary">{item.source}</Badge> : null }
            <Text style={styles.listItemSingleText} size={12} color={theme['c-font-label']} numberOfLines={1}>
              {item.author}{item.play_count ? ` · ${item.play_count}` : ''}
            </Text>
          </View>
        </View>
      </TouchableOpacity>
    </View>
  )
})

const styles = createStyle({
  listItem: {
    flexDirection: 'row',
    flexWrap: 'nowrap',
    paddingHorizontal: 8,
    alignItems: 'center',
    borderBottomWidth: 1,
  },
  listItemLeft: {
    flex: 1,
    flexGrow: 1,
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  sn: {
    width: 38,
    textAlign: 'center',
    paddingLeft: 3,
    paddingRight: 3,
  },
  itemInfo: {
    flexGrow: 1,
    flexShrink: 1,
    paddingRight: 2,
  },
  listItemSingle: {
    paddingTop: 2,
    flexDirection: 'row',
    alignItems: 'center',
  },
  listItemSingleText: {
    flexGrow: 0,
    flexShrink: 1,
    fontWeight: '300',
  },
})
