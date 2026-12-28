import { forwardRef } from 'react'
import { View, type TextStyle, type ViewProps } from 'react-native'
import { Button, type ButtonProps, type ButtonRef } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { Text } from '@/components/ui/text'
import { cn } from '@/components/ui/utils'
import { useTheme } from '@/store/theme/hook'

export { SECONDARY_HEADER_HEIGHT } from '@/config/constant'

/** Shared bar below a primary page header: fixed height, panel surface and one bottom rule. */
export function SecondaryHeader({ className, style, ...props }: ViewProps) {
  const theme = useTheme()
  return (
    <View
      className={cn('shrink-0 flex-row items-center px-2', className)}
      style={[
        {
          height: theme['h-secondary'],
          backgroundColor: theme['c-appbar'],
          borderBottomWidth: theme['b-header-border'],
          borderBottomColor: theme['c-appbar-border'],
        },
        style,
      ]}
      {...props}
    />
  )
}

interface HeaderTabProps extends Omit<ButtonProps, 'variant' | 'size' | 'children' | 'role'> {
  label: string
  selected?: boolean
}

/** Shared tab in a secondary bar: frame-free, accent-coloured when active. */
export const HeaderTab = forwardRef<ButtonRef, HeaderTabProps>(({ label, selected = false, className, accessibilityState, ...props }, ref) => {
  const theme = useTheme()
  return (
    <Button
      ref={ref}
      variant="ghost"
      size={null}
      role="tab"
      className={cn('h-11 shrink-0 px-2', className)}
      {...props}
      accessibilityState={{ ...accessibilityState, selected }}
    >
      <View className="items-center">
        <Text
          size={14}
          color={selected ? theme['c-tab-active'] : theme['c-tab-inactive']}
          style={{ fontWeight: String(theme['w-button']) as TextStyle['fontWeight'] }}
        >{label}</Text>
        {selected && theme['b-tab-indicator'] > 0 ? (
          <View style={{ marginTop: 2, height: 3, width: 24, borderRadius: 2, backgroundColor: theme['c-tab-active'] }} />
        ) : null}
      </View>
    </Button>
  )
})
HeaderTab.displayName = 'HeaderTab'

interface HeaderIconButtonProps extends Omit<ButtonProps, 'variant' | 'size' | 'children'> {
  icon: string
  label: string
}

/** Shared icon action at the trailing edge of a secondary bar. */
export const HeaderIconButton = forwardRef<ButtonRef, HeaderIconButtonProps>(({ icon, label, className, ...props }, ref) => {
  const theme = useTheme()
  return (
    <Button
      ref={ref}
      variant="ghost"
      size="icon"
      className={cn('size-11', className)}
      accessibilityLabel={label}
      {...props}
    >
      <Icon name={icon} rawSize={theme['s-header-icon']} />
    </Button>
  )
})
HeaderIconButton.displayName = 'HeaderIconButton'

interface HeaderTextButtonProps extends Omit<ButtonProps, 'variant' | 'size'> {
  label: string
}

/** Shared text action at the trailing edge of a secondary bar. */
export const HeaderTextButton = forwardRef<ButtonRef, HeaderTextButtonProps>(({ label, className, ...props }, ref) => (
  <Button
    ref={ref}
    variant="ghost"
    size={null}
    className={cn('h-11 shrink-0 px-2', className)}
    {...props}
  >
    {label}
  </Button>
))
HeaderTextButton.displayName = 'HeaderTextButton'
