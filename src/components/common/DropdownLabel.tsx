import { View } from 'react-native'
import { Icon } from './Icon'
import Text from './Text'

export default function DropdownLabel({ label }: { label: string }) {
  return (
    <View className="grow flex-row items-center gap-1 px-3">
      <Text className="shrink" numberOfLines={1} size={14}>{label}</Text>
      <Icon name="chevron-down" rawSize={12} />
    </View>
  )
}
