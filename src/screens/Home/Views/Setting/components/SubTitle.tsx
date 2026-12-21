import { memo } from 'react'
import { View } from 'react-native'

import { Separator } from '@/components/ui/separator'
import { Text } from '@/components/ui/text'

export default memo(({ title, children }: {
  title: string
  children: React.ReactNode | React.ReactNode[]
}) => (
  <View className="py-3">
    <Text variant="h4" className="text-sm">{title}</Text>
    <Separator className="my-2" />
    {children}
  </View>
))
