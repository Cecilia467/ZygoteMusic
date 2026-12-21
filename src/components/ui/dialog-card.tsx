import { View, type ViewProps } from 'react-native'
import { useI18n } from '@/lang'
import { Button } from './button'
import { Card } from './card'
import { Icon } from './icon'
import { Separator } from './separator'
import { Text } from './text'

export function DialogCard({ title, onClose, children, ...props }: ViewProps & { title?: string, onClose?: () => void }) {
  const t = useI18n()
  return (
    <Card floating {...props}>
      {Boolean(title) || onClose ? (
        <>
          <View className="min-h-11 flex-row items-center pl-4">
            <Text className="flex-1 py-2 pr-2 font-semibold" role="heading" size={16}>{title}</Text>
            {onClose && (
              <Button variant="ghost" size="icon" className="size-11" accessibilityLabel={t('close')} onPress={onClose}>
                <Icon name="close" size={16} />
              </Button>
            )}
          </View>
          <Separator className="opacity-30" />
        </>
      ) : null}
      {children}
    </Card>
  )
}
