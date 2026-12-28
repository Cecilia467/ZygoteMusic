import { useEffect, useRef } from 'react'
import { Animated, View } from 'react-native'
import { scaleSizeH, scaleSizeW } from '@/utils/pixelRatio'
import { tipDialog } from '@/utils/tools'
import { useTheme } from '@/store/theme/hook'
import { Button } from './button'
import { Icon } from './icon'
import { Text } from './text'
import { cn } from './utils'

export interface CheckBoxProps {
  check: boolean
  label?: string
  children?: React.ReactNode
  onChange: (check: boolean) => void
  disabled?: boolean
  need?: boolean
  size?: number
  marginRight?: number
  marginBottom?: number
  helpTitle?: string
  helpDesc?: string
  /** Stretch the row so trailing help buttons align to the right edge. */
  fullWidth?: boolean
}

export function CheckBox({ check, label, children, onChange, disabled, need, size = 1, marginRight = 0, marginBottom = 0, helpTitle, helpDesc, fullWidth = false }: CheckBoxProps) {
  const theme = useTheme()
  const scale = useRef(new Animated.Value(check ? 1 : 0)).current
  useEffect(() => {
    const animation = Animated.timing(scale, { toValue: check ? 1 : 0, duration: 200, useNativeDriver: true })
    animation.start()
    return () => { animation.stop() }
  }, [check, scale])
  const locked = disabled === true || (need === true && check)
  const showHelp = () => {
    void tipDialog({ title: helpTitle ?? '', message: helpDesc, btnText: global.i18n.t('understand') })
  }
  const boxSize = theme['s-checkbox'] * size
  const checkedFill = theme['c-checkbox-checked-bg'] !== 'transparent'
  const borderWidth = checkedFill && check ? 0 : theme['b-checkbox-border']
  return (
    <View className={cn('flex-row items-center', fullWidth ? 'w-full' : 'mr-4 shrink')} style={{ marginBottom: scaleSizeH(marginBottom) }}>
      <Button variant="plain" className="min-h-11 shrink flex-row items-center gap-2 py-1" role="checkbox"
        accessibilityState={{ checked: check, disabled: locked }} disabled={disabled}
        onPress={locked ? undefined : () => { onChange(!check) }}>
        <View
          style={{
            width: boxSize,
            height: boxSize,
            borderRadius: theme['r-checkbox'],
            borderWidth,
            borderColor: theme['c-checkbox-border'],
            backgroundColor: check ? theme['c-checkbox-checked-bg'] : theme['c-checkbox-bg'],
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {check && (
            <Animated.View style={{ transform: [{ scale }] }}>
              <Icon name="check" rawSize={boxSize * 0.72} color={theme['c-checkbox-check']} />
            </Animated.View>
          )}
        </View>
        <View className="shrink pr-1" style={{ marginRight: scaleSizeW(marginRight) }}>
          {label ? <Text size={theme['s-input-text'] ?? 14}>{label}</Text> : children}
        </View>
      </Button>
      {helpTitle ?? helpDesc ? (
        <Button variant="ghost" size="icon" className="ml-auto size-9" accessibilityLabel={helpTitle ?? helpDesc} onPress={showHelp}>
          <Icon size={14 * size} name="help" />
        </Button>
      ) : null}
    </View>
  )
}
