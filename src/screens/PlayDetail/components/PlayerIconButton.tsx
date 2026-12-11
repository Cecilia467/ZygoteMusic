import { ListIcon } from '@/components/OnlineList/ListPresentation'
import { Button } from '@/components/ui/button'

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
  return (
    <Button
      variant={selected ? 'default' : 'ghost'}
      size="icon"
      style={{ width: Math.max(44, width), height: Math.max(44, height) }}
      accessibilityLabel={label}
      accessibilityState={selected == null ? undefined : { selected }}
      onPress={onPress}
      onLongPress={onLongPress}
    >
      <ListIcon name={icon} rawSize={size} inverse={selected} {...(color && !selected ? { color } : {})} />
    </Button>
  )
}
