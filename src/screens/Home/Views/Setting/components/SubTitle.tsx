import { memo } from 'react'
import { View } from 'react-native'

import { Text } from '@/components/ui/text'

export default memo(({ title, children }: {
  title: string
  children: React.ReactNode | React.ReactNode[]
}) => (
  <View className="border-b border-divider py-3">
    <Text variant="h4" className="text-sm">{title}</Text>
    <View className="my-2 h-px" />
    {children}
  </View>
))
