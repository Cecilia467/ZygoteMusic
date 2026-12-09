import { memo } from 'react'
import { StyleSheet } from 'react-native'

import Button, { type BtnProps } from '@/components/common/Button'
import Text from '@/components/common/Text'
import { useTheme } from '@/store/theme/hook'
import { createStyle } from '@/utils/tools'

export type ButtonVariant = 'primary' | 'outline' | 'ghost'

export interface ButtonProps extends BtnProps {
  size?: number
  variant?: ButtonVariant
}

/**
 * 全站唯一按钮：0px 圆角、细边框、无阴影。
 * primary 为近黑/近白主色，outline 为描边按钮，ghost 为纯文字按钮。
 */
export default memo(({ disabled, size = 14, variant = 'primary', onPress, children, style }: ButtonProps) => {
  const theme = useTheme()

  const variantStyle = variant === 'primary'
    ? { backgroundColor: theme['c-button-background-selected'], borderColor: theme['c-button-background-selected'] }
    : variant === 'outline'
      ? { backgroundColor: 'transparent', borderColor: theme['c-border-background'] }
      : { backgroundColor: 'transparent', borderColor: 'transparent' }

  const textColor = variant === 'primary'
    ? theme['c-button-font-selected']
    : variant === 'ghost' ? theme['c-font-label'] : theme['c-font']

  return (
    <Button
      style={StyleSheet.compose({ ...styles.button, ...variantStyle }, style)}
      onPress={onPress}
      disabled={disabled}
    >
      <Text size={size} color={textColor}>{children}</Text>
    </Button>
  )
})

const styles = createStyle({
  button: {
    minHeight: 32,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 1,
    borderRadius: 0,
    marginRight: 10,
  },
})
