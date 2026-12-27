import { createElement, forwardRef, isValidElement, useMemo, type ComponentProps, type ComponentType } from 'react'
import { Platform, RefreshControl, View, type FlatListProps } from 'react-native'
import { Icon } from '@/components/ui/icon'
import { Button, type ButtonRef } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { cn } from '@/components/ui/utils'
import { useI18n } from '@/lang'
import { useTheme } from '@/store/theme/hook'

export const ListRowAction = forwardRef<ButtonRef, ComponentProps<typeof Button> & { label?: string }>(({ label, className, ...props }, ref) => {
  const t = useI18n()
  return (
    <Button ref={ref} accessibilityLabel={label ?? t('download_task_actions')} variant="ghost" size="icon" className={cn('h-full w-12', className)} {...props}>
      <Icon name="dots-vertical" size={16} />
    </Button>
  )
})

export function ListEmpty({ label, icon }: { label: string, icon?: string }) {
  return (
    <View className="flex-row items-center justify-center gap-2 px-4 py-6">
      {icon ? <Icon name={icon} size={16} /> : null}
      <Text className="shrink text-muted-foreground" size={14}>{label}</Text>
    </View>
  )
}

type ListStatus = 'loading' | 'refreshing' | 'end' | 'error' | 'idle'

// iOS 的原生下拉刷新依赖顶部回弹。关闭回弹后用列表内的按钮刷新，保留原有页头。
export function useListRefresh(status: ListStatus, onRefresh: () => void, Header?: FlatListProps<unknown>['ListHeaderComponent']) {
  const theme = useTheme()
  const t = useI18n()
  return useMemo(() => {
    if (Platform.OS !== 'ios') {
      return {
        ListHeaderComponent: Header,
        refreshControl: <RefreshControl
          colors={[theme['c-font']]}
          progressBackgroundColor={theme['c-surface']}
          refreshing={status === 'refreshing'}
          onRefresh={onRefresh}
        />,
      }
    }
    return {
      ListHeaderComponent: (
        <>
          {isValidElement(Header) ? Header : Header ? createElement(Header as ComponentType) : null}
          <Button variant="plain" size="default" className="items-center justify-center" disabled={status === 'loading' || status === 'refreshing'} onPress={onRefresh}>
            <Text size={13}>{t(status === 'refreshing' ? 'list_updating' : 'list_refresh')}</Text>
          </Button>
        </>
      ),
    }
  }, [Header, status, onRefresh, t, theme])
}

export function ListStatusFooter({ status, empty, onRetry, icon }: { status: ListStatus, empty: boolean, onRetry: () => void, icon?: string }) {
  const t = useI18n()
  if (status === 'idle' || status === 'refreshing') return null
  if (status === 'end' && empty) return <ListEmpty label={t('no_item')} icon={icon} />
  if (status === 'error') {
    return (
      <Button variant="outline" className="m-4 min-h-10" onPress={onRetry}>
        <Text size={12} className="text-center">{t('list_error')}</Text>
      </Button>
    )
  }
  return (
    <View accessibilityLiveRegion="polite" className="items-center px-4 py-3">
      <Text size={12} className="text-muted-foreground/75">{t(status === 'loading' ? 'list_loading' : 'list_end')}</Text>
    </View>
  )
}
