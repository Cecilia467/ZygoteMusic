import { scaleSizeW } from '@/utils/pixelRatio'
import { memo, type ReactNode } from 'react'
import { useTheme } from '@/store/theme/hook'
import { StyleSheet, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native'
import {
  ArrowLeft,
  AudioLines,
  Captions,
  CaptionsOff,
  ChartNoAxesCombined,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Circle,
  CirclePlay,
  CircleQuestionMark,
  Clock,
  Disc3,
  DoorOpen,
  Download,
  EllipsisVertical,
  Eraser,
  FolderPlus,
  Gauge,
  HardDrive,
  Heart,
  House,
  ListMusic,
  ListOrdered,
  ListPlus,
  LogOut,
  Menu,
  Minus,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  Repeat1,
  Search,
  Settings,
  Share2,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Square,
  SquareCheck,
  SquareMinus,
  ThumbsUp,
  Volume1,
  Volume2,
  VolumeOff,
  VolumeX,
  X,
  type LucideIcon,
} from 'lucide-react-native'

// All icon names are mapped to Lucide. Unmapped names render nothing instead of
// falling back to the legacy IcoMoon font.
const iconMap: Record<string, LucideIcon> = {
  add_folder: FolderPlus,
  'add-music': ListPlus,
  album: Disc3,
  available_updates: RefreshCw,
  'back-2': ArrowLeft,
  'checkbox-blank-outline': Square,
  'checkbox-marked': SquareCheck,
  'chevron-down': ChevronDown,
  'chevron-left': ChevronLeft,
  'chevron-left-2': ChevronsLeft,
  'chevron-right': ChevronRight,
  'chevron-right-2': ChevronsRight,
  close: X,
  comment: ListMusic,
  'dots-vertical': EllipsisVertical,
  'download-2': Download,
  eraser: Eraser,
  exit: LogOut,
  exit2: DoorOpen,
  full_stop: Circle,
  help: CircleQuestionMark,
  home: House,
  leaderboard: ChartNoAxesCombined,
  'list-loop': Repeat,
  'list-order': ListOrdered,
  'list-random': Shuffle,
  logo: AudioLines,
  love: Heart,
  'lyric-off': CaptionsOff,
  'lyric-on': Captions,
  menu: Menu,
  'minus-box': SquareMinus,
  music_time: Clock,
  nextMusic: SkipForward,
  pause: Pause,
  play: Play,
  'play-outline': CirclePlay,
  'playback-rate': Gauge,
  prevMusic: SkipBack,
  remove: Minus,
  'sd-card': HardDrive,
  'search-2': Search,
  setting: Settings,
  share: Share2,
  single: Repeat1,
  'single-loop': Repeat1,
  slider: SlidersHorizontal,
  'thumbs-up': ThumbsUp,
  'volume-higt': Volume2,
  'volume-low': Volume1,
  'volume-medium': Volume2,
  'volume-mute': VolumeX,
  'volume-off': VolumeOff,
}

interface IconProps {
  name: string
  size?: number
  color?: string
  rawSize?: number
  style?: StyleProp<TextStyle>
  // Kept for call-site compatibility with the previous font based icon set.
  allowFontScaling?: boolean
}

export const Icon = memo(({ name, size = 15, rawSize, color, style }: IconProps): ReactNode => {
  const theme = useTheme()
  const iconSize = rawSize ?? scaleSizeW(size)
  const flatStyle = style ? StyleSheet.flatten(style) : undefined
  const iconColor = color ?? flatStyle?.color ?? theme['c-font']
  const LucideIconComponent = iconMap[name]
  if (!LucideIconComponent) return null

  // 尺寸为 0 时 absoluteStrokeWidth 会计算为 Infinity，原生 SVG 会直接报错
  if (!(iconSize > 0)) return null
  return (
    <View style={[styles.lucideWrap, flatStyle as ViewStyle]}>
      <LucideIconComponent
        size={iconSize}
        color={iconColor}
        strokeWidth={1.8}
        absoluteStrokeWidth
      />
    </View>
  )
})

const styles = StyleSheet.create({
  lucideWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
})

export {
  // keep the export shape of the old module for compatibility
}
