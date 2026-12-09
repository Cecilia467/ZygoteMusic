import { memo } from 'react'
import { View, TouchableOpacity } from 'react-native'
import { Icon } from '@/components/common/Icon'
import { useTheme } from '@/store/theme/hook'
import Text from '@/components/common/Text'
import { type RowInfo, createStyle } from '@/utils/tools'

export interface PathItem {
  name: string
  path: string
  isDir: boolean
  mtime?: Date
  desc?: string
  size?: number
  sizeText?: string
  disabled?: boolean
}

export default memo(({ item, onPress, rowInfo }: {
  item: PathItem
  onPress: (item: PathItem) => void
  rowInfo: RowInfo
}) => {
  const theme = useTheme()

  return (
    <View
      style={{ ...styles.listItem, width: rowInfo.rowWidth, borderBottomColor: theme['c-border-background'] }}
      onStartShouldSetResponder={() => true}
    >
      <TouchableOpacity
        style={{ ...styles.content, opacity: item.disabled ? 0.3 : 1 }}
        disabled={item.disabled}
        onPress={() => { onPress(item) }}
      >
        <View style={styles.itemInfo}>
          <Text style={styles.listItemTitleText} size={14} numberOfLines={1}>{item.name}</Text>
          <Text style={styles.listItemDesc} size={12} color={theme['c-font-label']} numberOfLines={1}>{item.mtime ? new Date(item.mtime).toLocaleString() : item.desc}</Text>
        </View>
        {
          item.isDir
            ? <Icon name="chevron-right" color={theme['c-font-label']} size={16} />
            : <Text style={styles.size} size={12} color={theme['c-font-label']}>{item.sizeText}</Text>
        }
      </TouchableOpacity>
    </View>
  )
})

const styles = createStyle({
  listItem: {
    width: '100%',
    borderBottomWidth: 1,
  },
  content: {
    flexDirection: 'row',
    flexWrap: 'nowrap',
    minHeight: 48,
    paddingHorizontal: 8,
    paddingVertical: 11,
    alignItems: 'center',
  },
  itemInfo: {
    flexGrow: 1,
    flexShrink: 1,
    paddingRight: 8,
  },
  listItemTitleText: {
    flexGrow: 0,
    flexShrink: 1,
  },
  listItemDesc: {
    paddingTop: 2,
  },
  size: {
    flexGrow: 0,
    flexShrink: 0,
  },
})
