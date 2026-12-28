import { Text, TextContext } from '@/components/ui/text'
import { cn } from '@/components/ui/utils'
import { View } from 'react-native'
import { useTheme } from '@/store/theme/hook'
import type { TextStyle } from 'react-native'

export type CardVariant = 'card' | 'dialog' | 'menu' | 'sheet'

const VARIANT_TOKENS: Record<CardVariant, { bg: string, border: string, radius: string, elevation: string }> = {
  card: { bg: 'c-card', border: 'c-card-border', radius: 'r-card', elevation: 'e-card' },
  dialog: { bg: 'c-dialog', border: 'c-dialog-border', radius: 'r-dialog', elevation: 'e-dialog' },
  menu: { bg: 'c-menu', border: 'c-menu-border', radius: 'r-menu', elevation: 'e-menu' },
  sheet: { bg: 'c-sheet', border: 'c-sheet-border', radius: 'r-sheet', elevation: 'e-sheet' },
}

function Card({
  className,
  floating,
  variant,
  style,
  ...props
}: React.ComponentProps<typeof View> & { floating?: boolean, variant?: CardVariant }) {
  const theme = useTheme()
  const resolved = variant ?? (floating ? 'dialog' : 'card')
  const tokens = VARIANT_TOKENS[resolved]
  const borderColor = theme[tokens.border as keyof typeof theme] as string
  const elevation = theme[tokens.elevation as keyof typeof theme] as number
  return (
    <TextContext.Provider value="body">
      <View
        className={cn(
          'flex-col overflow-hidden',
          floating ? 'shrink' : 'gap-6 py-4',
          className,
        )}
        style={[
          {
            backgroundColor: theme[tokens.bg as keyof typeof theme] as string,
            borderColor,
            borderWidth: borderColor === 'transparent' ? 0 : 1,
            borderRadius: theme[tokens.radius as keyof typeof theme] as number,
            ...(elevation > 0 ? { elevation } : {}),
          },
          style,
        ]}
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
  style,
  ...props
}: React.ComponentProps<typeof Text> & React.RefAttributes<typeof Text>) {
  const theme = useTheme()
  return (
    <Text
      ref={ref}
      role="heading"
      aria-level={3}
      className={cn('font-semibold leading-none', className)}
      style={[{ fontWeight: String(theme['w-title']) as TextStyle['fontWeight'] }, style]}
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
