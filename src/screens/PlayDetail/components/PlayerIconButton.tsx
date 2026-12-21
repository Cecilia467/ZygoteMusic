import { Icon } from '@/components/ui/icon'
import { Button } from '@/components/ui/button'

interface Props {
  icon: string
  size?: number
  label: string
  selected?: boolean
  onPress: () => void
  onLongPress?: () => void
}

export default function PlayerIconButton({ icon, size = 20, label, selected, onPress, onLongPress }: Props) {
  return (
    <Button
      variant={selected ? 'default' : 'ghost'}
      size={null}
      className="size-11"
      accessibilityLabel={label}
      accessibilityState={selected == null ? undefined : { selected }}
      onPress={onPress}
      onLongPress={onLongPress}
    >
      <Icon name={icon} rawSize={size} />
    </Button>
  )
}
