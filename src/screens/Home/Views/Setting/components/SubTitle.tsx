import { memo } from 'react'
import { View } from 'react-native'

import { Separator } from '@/components/ui/separator'
import { Text } from '@/components/ui/text'

export default memo(({ title, children }: {
  title: string
  children: React.ReactNode | React.ReactNode[]
}) => (
  <View className="py-3">
    <Text variant="h4" className="text-sm font-semibold text-black dark:text-white">{title}</Text>
    <Separator className="mb-2 mt-2 bg-black/10 dark:bg-white/15" />
    {children}
  </View>
))
