import { View, type ViewProps } from 'react-native'
import { cn } from './utils'

/** Keep the selection outline out of the measured row and its touch targets. */
export function Row({ selected, className, children, ...props }: ViewProps & { selected?: boolean }) {
  return (
    <View className={cn('border-b border-divider', selected && 'bg-selected', className)} {...props}>
      {children}
      {selected && <View pointerEvents="none" className="absolute inset-0 border border-selected-line" />}
    </View>
  )
}
