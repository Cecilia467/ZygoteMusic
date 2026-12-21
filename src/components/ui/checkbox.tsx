import { useEffect, useRef } from 'react'
import { Animated, View } from 'react-native'
import { scaleSizeH, scaleSizeW } from '@/utils/pixelRatio'
import { tipDialog } from '@/utils/tools'
import { useTheme } from '@/store/theme/hook'
import { Button } from './button'
import { Icon } from './icon'
import { Text } from './text'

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
}

export function CheckBox({ check, label, children, onChange, disabled, need, size = 1, marginRight = 0, marginBottom = 0, helpTitle, helpDesc }: CheckBoxProps) {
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
  return (
    <View className="mr-4 shrink flex-row items-center" style={{ marginBottom: scaleSizeH(marginBottom) }}>
      <Button variant="plain" className="shrink flex-row items-center gap-1 py-1" role="checkbox"
        accessibilityState={{ checked: check, disabled: locked }} disabled={disabled}
        onPress={locked ? undefined : () => { onChange(!check) }}>
        <View>
          <Icon name="checkbox-blank-outline" size={18 * size} color={theme['c-border-background']} />
          <Animated.View style={{ position: 'absolute', transform: [{ scale }] }}>
            <Icon name="checkbox-marked" size={18 * size} />
          </Animated.View>
        </View>
        <View className="shrink pr-1" style={{ marginRight: scaleSizeW(marginRight) }}>
          {label ? <Text size={14 * size}>{label}</Text> : children}
        </View>
      </Button>
      {helpTitle ?? helpDesc ? (
        <Button variant="ghost" size={null} className="px-2 py-1" accessibilityLabel={helpTitle ?? helpDesc} onPress={showHelp}>
          <Icon size={14 * size} name="help" />
        </Button>
      ) : null}
    </View>
  )
}
