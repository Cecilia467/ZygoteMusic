import { useMemo, useRef, type ComponentRef } from 'react'
import { TouchableOpacity, View, type DimensionValue } from 'react-native'

import Text from '@/components/common/Text'
import Badge, { type BadgeType } from '@/components/common/Badge'
import { Icon } from '@/components/common/Icon'
import { useTheme } from '@/store/theme/hook'
import { createStyle } from '@/utils/tools'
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

const getBadgeType = (quality: LX.Quality): BadgeType => {
  switch (quality) {
    case 'flac24bit':
    case 'flac':
    case 'ape':
    case 'wav':
      return 'secondary'
    case '320k':
      return 'tertiary'
    default:
      return 'normal'
  }
}

export default ({ item, index, isPlaying, onPlay, onShowMenu }: Props) => {
  const theme = useTheme()
  // 在渲染时计算，确保与搜索结果、歌单等列表行高一致
  const itemHeight = scaleSizeH(LIST_ITEM_HEIGHT)

  const statusColor = useMemo(() => {
    switch (item.status) {
      case 'completed':
        return theme['c-primary']
      case 'error':
        return theme['c-badge-tertiary'] ?? theme['c-primary']
      case 'run':
        return theme['c-primary-font']
      default:
        return theme['c-500']
    }
  }, [item.status, theme])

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
    <View style={{ ...styles.listItem, height: itemHeight, borderBottomColor: theme['c-border-background'] }}>
      <TouchableOpacity style={styles.listItemLeft} activeOpacity={isComplate ? 0.3 : 1} onPress={handleMainPress}>
        {
          isPlaying
            ? <Icon style={styles.sn} name="play-outline" size={16} color={theme['c-primary-font']} />
            : <Text style={styles.sn} size={12} color={theme['c-font-label']}>{index + 1}</Text>
        }
        <View style={styles.itemInfo}>
          <Text size={14} color={isPlaying ? theme['c-primary-font'] : theme['c-font']} numberOfLines={1}>{musicInfo.name}</Text>
          <View style={styles.listItemSingle}>
            <Badge type={getBadgeType(item.metadata.quality)}>{item.metadata.quality.toUpperCase()}</Badge>
            <Text style={styles.listItemSingleText} size={12} color={isPlaying ? theme['c-primary-alpha-200'] : theme['c-font-label']} numberOfLines={1}>
              <Text size={12} color={statusColor}>{item.statusText}</Text>
              {item.speed ? ` · ${item.speed}` : ''}
              {musicInfo.singer ? ` · ${musicInfo.singer}` : ''}
            </Text>
          </View>
        </View>
        <Text style={styles.progressText} size={12} color={theme['c-font-label']} numberOfLines={1}>{progressText}</Text>
      </TouchableOpacity>
      <TouchableOpacity onPress={handleShowMenu} ref={moreButtonRef} style={styles.moreButton}>
        <Icon name="dots-vertical" style={{ color: theme['c-font-label'] }} size={16} />
      </TouchableOpacity>
      {
        isComplate
          ? null
          : (
              <View style={styles.progressBar}>
                <View style={{ ...styles.progressFill, width: progressWidth, backgroundColor: statusColor }} />
              </View>
            )
      }
    </View>
  )
}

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
    paddingTop: 3,
    flexDirection: 'row',
    alignItems: 'center',
  },
  listItemSingleText: {
    flexGrow: 0,
    flexShrink: 1,
    fontWeight: '300',
  },
  progressText: {
    flexGrow: 0,
    flexShrink: 0,
    paddingLeft: 8,
  },
  moreButton: {
    height: '80%',
    paddingLeft: 16,
    paddingRight: 8,
    justifyContent: 'center',
  },
  progressBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 2,
    backgroundColor: 'rgba(150, 150, 150, 0.15)',
  },
  progressFill: {
    height: '100%',
  },
})
