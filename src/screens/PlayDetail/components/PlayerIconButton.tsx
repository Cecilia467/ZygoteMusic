import { View } from 'react-native'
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
      variant="ghost"
      size="icon"
      className="size-11"
      accessibilityLabel={label}
      accessibilityState={selected == null ? undefined : { selected }}
      onPress={onPress}
      onLongPress={onLongPress}
    >
      <Icon name={icon} rawSize={size} />
      {selected && <View pointerEvents="none" className="absolute bottom-1 h-0.5 w-3 bg-foreground" />}
    </Button>
  )
}
