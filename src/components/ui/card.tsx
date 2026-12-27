import { Text, TextContext } from '@/components/ui/text'
import { cn } from '@/components/ui/utils'
import { View } from 'react-native'
import { useTheme } from '@/store/theme/hook'

function Card({
  className,
  floating,
  style,
  ...props
}: React.ComponentProps<typeof View> & { floating?: boolean }) {
  const theme = useTheme()
  return (
    <TextContext.Provider value="body">
      <View
        className={cn(
          'flex-col overflow-hidden border border-border',
          floating ? 'shrink bg-popover' : 'gap-6 bg-card py-4',
          className,
        )}
        style={[{ borderRadius: floating ? theme['r-popover'] : theme['r-card'] }, style]}
        {...props}
      />
    </TextContext.Provider>
  )
}

function CardHeader({
  className,
  ...props
}: React.ComponentProps<typeof View> & React.RefAttributes<View>) {
  return <View className={cn('flex flex-col gap-1.5 px-6', className)} {...props} />
}

function CardTitle({
  className,
  ref,
  ...props
}: React.ComponentProps<typeof Text> & React.RefAttributes<typeof Text>) {
  return (
    <Text
      ref={ref}
      role="heading"
      aria-level={3}
      className={cn('font-semibold leading-none', className)}
      {...props}
    />
  )
}

function CardDescription({
  className,
  ...props
}: React.ComponentProps<typeof Text> & React.RefAttributes<typeof Text>) {
  return <Text className={cn('text-muted-foreground text-sm', className)} {...props} />
}

function CardContent({
  className,
  ...props
}: React.ComponentProps<typeof View> & React.RefAttributes<View>) {
  return <View className={cn('px-6', className)} {...props} />
}

function CardFooter({
  className,
  ...props
}: React.ComponentProps<typeof View> & React.RefAttributes<View>) {
  return <View className={cn('flex flex-row items-center px-6', className)} {...props} />
}

export { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle }
