import { View } from 'react-native'
import { Icon } from '@/components/ui/icon'
import { Text } from '@/components/ui/text'

export default function DropdownLabel({ label }: { label: string }) {
  return (
    <View className="h-11 flex-row items-center gap-1 px-2">
      <Text className="shrink font-semibold" numberOfLines={1} size={14}>{label}</Text>
      <Icon name="chevron-down" rawSize={12} />
    </View>
  )
}
