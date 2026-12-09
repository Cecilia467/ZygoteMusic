import { Icon } from '@/components/common/Icon'
import { Button } from '@/components/ui/button'
import { useTheme } from '@/store/theme/hook'

interface Props {
  icon: string
  width?: number
  height?: number
  size?: number
  color?: string
  label?: string
  selected?: boolean
  onPress: () => void
  onLongPress?: () => void
}

export default function PlayerIconButton({ icon, width = 40, height = 40, size = 20, color, label, selected, onPress, onLongPress }: Props) {
  const theme = useTheme()
  return (
    <Button
      variant={selected ? 'default' : 'ghost'}
      size="icon"
      className="rounded-none shadow-none active:opacity-60"
      style={{ width, height }}
      accessibilityLabel={label}
      accessibilityState={selected == null ? undefined : { selected }}
      onPress={onPress}
      onLongPress={onLongPress}
    >
      <Icon name={icon} rawSize={size} color={selected ? theme['c-button-font-selected'] : color} />
    </Button>
  )
}
