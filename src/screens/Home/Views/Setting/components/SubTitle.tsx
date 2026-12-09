import { memo } from 'react'

import { View } from 'react-native'
import { createStyle } from '@/utils/tools'
import Text from '@/components/common/Text'
import { useTheme } from '@/store/theme/hook'

export default memo(({ title, children }: {
  title: string
  children: React.ReactNode | React.ReactNode[]
}) => {
  const theme = useTheme()
  return (
    <View style={styles.container}>
      <Text style={styles.title} size={13} color={theme['c-font-label']}>{title}</Text>
      {children}
    </View>
  )
})


const styles = createStyle({
  container: {
    // 与上一行保持和普通列表行一致的视觉间距
    marginTop: 16,
  },
  title: {
    marginBottom: 8,
    fontWeight: '600',
    letterSpacing: 0.2,
  },
})
