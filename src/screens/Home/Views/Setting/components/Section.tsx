import { View } from 'react-native'

import { createStyle } from '@/utils/tools'
import { useTheme } from '@/store/theme/hook'
import Text from '@/components/common/Text'


interface Props {
  title: string
  children: React.ReactNode | React.ReactNode[]
}

export default ({ title, children }: Props) => {
  const theme = useTheme()

  return (
    <View style={styles.container}>
      <Text style={styles.title} size={18} color={theme['c-font']}>{title}</Text>
      <View style={{ borderTopWidth: 1, borderTopColor: theme['c-border-background'] }}>
        {children}
      </View>
    </View>
  )
}


const styles = createStyle({
  container: {
    // 保持与原先“SubTitle 底部间距 + Section 底部间距”相同的分组间距
    marginBottom: 48,
  },
  title: {
    marginBottom: 12,
    fontWeight: '600',
    letterSpacing: 0.2,
  },
})
