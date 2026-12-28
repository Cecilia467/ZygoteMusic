import { View, type ViewProps } from 'react-native'
import { useTheme } from '@/store/theme/hook'
import { cn } from './utils'

/** Keep the selection outline out of the measured row and its touch targets. */
export function Row({ selected, divider, className, children, style, ...props }: ViewProps & { selected?: boolean, divider?: boolean }) {
  const theme = useTheme()
  const showDivider = divider ?? theme['b-row-divider'] > 0
  const showSelectionBorder = selected && theme['c-selected-border'] !== 'transparent'
  return (
    <View
      className={cn(selected && 'bg-selected', className)}
      style={[
        showDivider ? { borderBottomWidth: 1, borderBottomColor: theme['c-divider'] } : undefined,
        style,
      ]}
      {...props}
    >
      {children}
      {showSelectionBorder && <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, borderWidth: 1, borderColor: theme['c-selected-border'] }} />}
    </View>
  )
}
