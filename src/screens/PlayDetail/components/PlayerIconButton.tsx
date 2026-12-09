import { Icon } from '@/components/common/Icon'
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
      className={selected ? 'rounded-none bg-[#eeeeeb] shadow-none active:opacity-60' : 'rounded-none bg-transparent shadow-none active:bg-[#333333]'}
      style={{ width: Math.max(44, width), height: Math.max(44, height) }}
      accessibilityLabel={label}
      accessibilityState={selected == null ? undefined : { selected }}
      onPress={onPress}
      onLongPress={onLongPress}
    >
      <Icon name={icon} rawSize={size} color={selected ? '#181818' : color ?? '#eeeeeb'} />
    </Button>
  )
}
