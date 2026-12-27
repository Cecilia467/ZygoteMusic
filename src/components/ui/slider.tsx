import { memo } from 'react'

import NativeSlider, { type SliderProps as _SliderProps } from '@react-native-community/slider'
import { useTheme } from '@/store/theme/hook'

export type SliderProps = Pick<_SliderProps,
'value'
| 'minimumValue'
| 'maximumValue'
| 'onSlidingStart'
| 'onSlidingComplete'
| 'onValueChange'
| 'step'
| 'style'
| 'accessibilityLabel'
>

export const Slider = memo(({ style, minimumValue, onValueChange, ...props }: SliderProps) => {
  const theme = useTheme()

  const handleValueChange = (value: number) => {
    // 修复当value小于等于minimumValue时，首次调用会传入0的问题
    onValueChange?.(Math.max(value, minimumValue ?? 0))
  }

  return (
    <NativeSlider
      {...props}
      style={[{ flex: 1, height: 40 }, style]}
      minimumValue={minimumValue}
      minimumTrackTintColor={theme['c-primary-border']}
      maximumTrackTintColor={theme['c-track']}
      thumbTintColor={theme['c-primary-border']}
      onValueChange={handleValueChange}
    />
  )
})
