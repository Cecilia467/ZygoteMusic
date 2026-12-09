import { useRef, useImperativeHandle, forwardRef, useCallback, type ComponentRef } from 'react'
import { type TextInput, View, TouchableOpacity, StyleSheet, type TextInputProps } from 'react-native'

import { Icon } from '@/components/common/Icon'
import { Input as UniwindInput } from '@/components/ui/input'
import { cn } from '@/components/ui/utils'
import { createStyle } from '@/utils/tools'
import { useTheme } from '@/store/theme/hook'
import { setSpText } from '@/utils/pixelRatio'
import { useFontFamily } from '@/theme/fontFamily'

const styles = createStyle({
  content: {
    flexDirection: 'row',
    flexGrow: 1,
    flexShrink: 1,
    alignItems: 'center',
  },
  input: {
    borderRadius: 0,
    paddingTop: 0,
    paddingBottom: 0,
    height: 32,
    paddingLeft: 5,
    paddingRight: 0,
    flexGrow: 1,
    flexShrink: 1,
  },
  clearBtnContent: {
    flexGrow: 0,
    flexShrink: 0,
  },
  clearBtn: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
})

export interface InputProps extends TextInputProps {
  onChangeText?: (value: string) => void
  onClearText?: () => void
  clearBtn?: boolean
  size?: number
}

export interface InputType {
  blur: () => void
  focus: () => void
  clear: () => void
  isFocused: () => boolean
}

export default forwardRef<InputType, InputProps>(({ onChangeText, onClearText, clearBtn, className, style, size = 14, value = '', ...props }, ref) => {
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null)
  const theme = useTheme()
  const fontFamily = useFontFamily()

  useImperativeHandle(ref, () => ({
    blur() {
      inputRef.current?.blur()
    },
    focus() {
      inputRef.current?.focus()
    },
    clear() {
      inputRef.current?.clear()
    },
    isFocused() {
      return inputRef.current?.isFocused() ?? false
    },
  }))

  const clearText = useCallback(() => {
    inputRef.current?.clear()
    onChangeText?.('')
    onClearText?.()
  }, [onChangeText, onClearText])

  return (
    <View style={styles.content}>
      <UniwindInput
        className={cn('h-8 w-auto rounded-none border-0 bg-transparent text-[14px] leading-5 shadow-none dark:bg-transparent', className)}
        autoCapitalize="none"
        onChangeText={onChangeText}
        autoComplete="off"
        value={value}
        style={StyleSheet.compose({ ...styles.input, fontFamily, color: theme['c-font'], fontSize: setSpText(size) }, style)}
        placeholderTextColor={theme['c-font-label']}
        selectionColor={theme['c-primary-light-100-alpha-300']}
        ref={inputRef}
        {...props}
      />
      {clearBtn && value
        ? <View style={styles.clearBtnContent}>
            <TouchableOpacity style={styles.clearBtn} onPress={clearText}>
              <Icon name="remove" color={theme['c-font-label']} size={16} />
            </TouchableOpacity>
          </View>
        : null
      }
    </View>
  )
})
