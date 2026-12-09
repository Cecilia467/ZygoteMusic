import { forwardRef, type ComponentProps, type ComponentRef, type ReactNode } from 'react'
import { View } from 'react-native'
import { useCSSVariable } from 'uniwind'
import { Icon } from '@/components/common/Icon'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Text } from '@/components/ui/text'
import { cn } from '@/components/ui/utils'
import { useI18n } from '@/lang'
import { useFontFamily } from '@/theme/fontFamily'
import { setSpText } from '@/utils/pixelRatio'

export function ListText({ size = 14, className, style, ...props }: ComponentProps<typeof Text> & { size?: number }) {
  const fontFamily = useFontFamily()
  return <Text className={cn('leading-[normal]', className)} style={[{ fontSize: setSpText(size), fontFamily }, style]} {...props} />
}

export function ListIcon({ inverse = false, ...props }: ComponentProps<typeof Icon> & { inverse?: boolean }) {
  const color = useCSSVariable(inverse ? '--background' : '--foreground')
  return <Icon color={typeof color === 'string' ? color : undefined} {...props} />
}

export function ListBadge({ children }: { children: ReactNode }) {
  return (
    <Badge variant="outline" className="rounded-none border-border/50 px-1 py-0">
      <ListText size={10} className="font-semibold" numberOfLines={1}>{children}</ListText>
    </Badge>
  )
}

export const ListRowAction = forwardRef<ComponentRef<typeof Button>, ComponentProps<typeof Button> & { label?: string }>(({ label, className, ...props }, ref) => {
  const t = useI18n()
  return (
    <Button ref={ref} accessibilityLabel={label ?? t('download_task_actions')} variant="ghost" size="icon" className={cn('h-full w-10 flex-col rounded-none border-l border-border/15 active:bg-foreground/10', className)} {...props}>
      <ListIcon name="dots-vertical" size={16} />
    </Button>
  )
})

export function ListEmpty({ label, icon = 'comment' }: { label: string, icon?: string }) {
  return (
    <Card className="m-4 items-center gap-3 rounded-none border-border/30 px-4 py-8 shadow-none">
      <View className="size-10 items-center justify-center border border-border/50">
        <ListIcon name={icon} size={18} />
      </View>
      <ListText className="text-center font-medium">{label}</ListText>
    </Card>
  )
}

type ListStatus = 'loading' | 'refreshing' | 'end' | 'error' | 'idle'

export function ListStatusFooter({ status, empty, onRetry, icon }: { status: ListStatus, empty: boolean, onRetry: () => void, icon?: string }) {
  const t = useI18n()
  if (status === 'idle' || status === 'refreshing') return null
  if (status === 'end' && empty) return <ListEmpty label={t('no_item')} icon={icon} />
  if (status === 'error') {
    return (
      <Button variant="outline" className="m-4 min-h-10 rounded-none border-border/40 shadow-none" onPress={onRetry}>
        <ListText size={12} className="text-center">{t('list_error')}</ListText>
      </Button>
    )
  }
  return (
    <View accessibilityLiveRegion="polite" className="items-center px-4 py-3">
      <ListText size={12} className="text-muted-foreground/75">{t(status === 'loading' ? 'list_loading' : 'list_end')}</ListText>
    </View>
  )
}
