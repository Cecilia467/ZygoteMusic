import { memo } from 'react'
import { View, type TextStyle } from 'react-native'

import { Text } from '@/components/ui/text'
import { useTheme } from '@/store/theme/hook'

export default memo(({ title, children }: {
  title: string
  children: React.ReactNode | React.ReactNode[]
}) => {
  const theme = useTheme()
  return (
    <View
      className="py-2"
      style={{ borderBottomWidth: theme['b-row-divider'], borderBottomColor: theme['c-divider'] }}
    >
      <Text variant="h4" className="text-sm" style={{ fontWeight: String(theme['w-title']) as TextStyle['fontWeight'] }}>{title}</Text>
      <View className="my-1.5 h-px" />
      {children}
    </View>
  )
})
