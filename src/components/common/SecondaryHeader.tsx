import { forwardRef } from 'react'
import { View, type ViewProps } from 'react-native'
import { Button, type ButtonProps, type ButtonRef } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { Text } from '@/components/ui/text'
import { cn } from '@/components/ui/utils'
import { SECONDARY_HEADER_HEIGHT } from '@/config/constant'

export { SECONDARY_HEADER_HEIGHT }

/** Shared bar below a primary page header: fixed height, panel surface and one bottom rule. */
export function SecondaryHeader({ className, style, ...props }: ViewProps) {
  return (
    <View
      className={cn('shrink-0 flex-row items-center border-b border-border bg-panel px-2', className)}
      style={[{ height: SECONDARY_HEADER_HEIGHT }, style]}
      {...props}
    />
  )
}

interface HeaderTabProps extends Omit<ButtonProps, 'variant' | 'size' | 'children' | 'role'> {
  label: string
  selected?: boolean
}

/** Shared tab in a secondary bar: frame-free, semibold when active and muted otherwise. */
export const HeaderTab = forwardRef<ButtonRef, HeaderTabProps>(({ label, selected = false, className, accessibilityState, ...props }, ref) => (
  <Button
    ref={ref}
    variant="ghost"
    size={null}
    role="tab"
    className={cn('h-11 shrink-0 px-2', className)}
    {...props}
    accessibilityState={{ ...accessibilityState, selected }}
  >
    <Text size={14} className={selected ? 'font-semibold' : 'font-normal text-muted-foreground'}>{label}</Text>
  </Button>
))
HeaderTab.displayName = 'HeaderTab'

interface HeaderIconButtonProps extends Omit<ButtonProps, 'variant' | 'size' | 'children'> {
  icon: string
  label: string
}

/** Shared icon action at the trailing edge of a secondary bar. */
export const HeaderIconButton = forwardRef<ButtonRef, HeaderIconButtonProps>(({ icon, label, className, ...props }, ref) => (
  <Button
    ref={ref}
    variant="ghost"
    size="icon"
    className={cn('size-11', className)}
    accessibilityLabel={label}
    {...props}
  >
    <Icon name={icon} rawSize={18} />
  </Button>
))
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
