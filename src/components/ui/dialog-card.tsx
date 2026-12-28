import { View, type ViewProps } from 'react-native'
import { useI18n } from '@/lang'
import { useTheme } from '@/store/theme/hook'
import { Button } from './button'
import { Card } from './card'
import { Icon } from './icon'
import { Separator } from './separator'
import { Text } from './text'

export function DialogCard({ title, onClose, variant = 'dialog', sheetPosition = 'bottom', style, children, ...props }: ViewProps & {
  title?: string
  onClose?: () => void
  variant?: 'dialog' | 'sheet'
  sheetPosition?: 'top' | 'bottom' | 'left' | 'right'
}) {
  const t = useI18n()
  const theme = useTheme()
  // 默认主题保留标题下的细分隔线；MD3 / MD3E / MIUIx 的对话框与底部面板按规范不加分隔线。
  const showDivider = theme['c-dialog-border'] !== 'transparent'
  const sheetRadius = variant === 'sheet'
    ? {
        borderTopLeftRadius: sheetPosition === 'bottom' || sheetPosition === 'right' ? theme['r-sheet'] : 0,
        borderTopRightRadius: sheetPosition === 'bottom' || sheetPosition === 'left' ? theme['r-sheet'] : 0,
        borderBottomLeftRadius: sheetPosition === 'top' || sheetPosition === 'right' ? theme['r-sheet'] : 0,
        borderBottomRightRadius: sheetPosition === 'top' || sheetPosition === 'left' ? theme['r-sheet'] : 0,
      }
    : undefined
  return (
    <Card floating variant={variant} style={[style, sheetRadius]} {...props}>
      {Boolean(title) || onClose ? (
        <>
          <View className="min-h-11 flex-row items-center pl-4">
            <Text
              className="flex-1 py-2 pr-2"
              role="heading"
              size={theme['s-dialog-title']}
              style={{ fontWeight: String(theme['w-title']) as any, textAlign: theme['a-dialog-title'] as any }}
            >{title}</Text>
            {onClose && (
              <Button variant="ghost" size="icon" className="size-11" accessibilityLabel={t('close')} onPress={onClose}>
                <Icon name="close" size={16} />
              </Button>
            )}
          </View>
          {showDivider ? <Separator /> : null}
        </>
      ) : null}
      {children}
    </Card>
  )
}
