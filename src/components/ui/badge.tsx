import { View, type ViewProps } from 'react-native'
import { useTheme } from '@/store/theme/hook'
import { cn } from './utils'
import { Text } from './text'

export function Badge({ children, className, style, ...props }: ViewProps) {
  const theme = useTheme()
  return (
    <View
      className={cn('shrink-0 flex-row items-center justify-center', className)}
      style={[
        {
          paddingHorizontal: theme['s-badge-px'],
          backgroundColor: theme['c-badge-bg'],
          borderRadius: theme['r-badge'],
        },
        style,
      ]}
      {...props}
    >
      {typeof children === 'string' || typeof children === 'number'
        ? <Text size={11} numberOfLines={1} color={theme['c-badge-fg']} style={{ fontWeight: '500', lineHeight: 16 }}>{children}</Text>
        : children}
    </View>
  )
}
