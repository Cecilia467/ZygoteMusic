import { View, type ViewProps } from 'react-native'
import { cn } from './utils'
import { Text } from './text'

export function Badge({ children, className, ...props }: ViewProps) {
  return (
    <View className={cn('shrink-0 flex-row items-center justify-center border border-border px-1', className)} {...props}>
      {typeof children === 'string' || typeof children === 'number'
        ? <Text size={10} numberOfLines={1} className="font-semibold">{children}</Text>
        : children}
    </View>
  )
}
