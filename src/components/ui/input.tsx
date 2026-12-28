import { useCallback, useRef, useState } from 'react'
import { TextInput, View } from 'react-native'
import { useTheme } from '@/store/theme/hook'
import { useFontFamily } from '@/theme/fontFamily'
import { setSpText } from '@/utils/pixelRatio'
import { Button } from './button'
import { Icon } from './icon'
import { cn } from './utils'

export type InputType = React.ComponentRef<typeof TextInput>
export type InputProps = React.ComponentPropsWithRef<typeof TextInput> & {
  variant?: 'default' | 'inline'
  size?: number
  clearBtn?: boolean
  clearButtonLabel?: string
  onClearText?: () => void
}

export function Input({ ref, variant, className, style, size, clearBtn, clearButtonLabel, onClearText, onFocus, onBlur, ...props }: InputProps) {
  const theme = useTheme()
  const fontFamily = useFontFamily()
  const [focused, setFocused] = useState(false)
  const input = useRef<InputType>(null)
  const outlined = variant !== 'inline'
  // `clearBtn` changes the tree shape, which remounts the TextInput. A callback
  // ref keeps the forwarded handle pointing at the current instance.
  const setInputRef = useCallback((node: InputType | null) => {
    input.current = node
    if (typeof ref === 'function') ref(node)
    else if (ref) ref.current = node
  }, [ref])
  const clear = () => {
    input.current?.clear()
    props.onChangeText?.('')
    onClearText?.()
  }
  const field = (
    <TextInput
      ref={setInputRef}
      autoCapitalize="none"
      autoComplete="off"
      underlineColorAndroid="transparent"
      placeholderTextColor={theme['c-input-placeholder']}
      selectionColor={theme['c-selection']}
      // 与 Text 一致，输入框字号只由应用控制，避免系统字体缩放造成页面文字变小
      allowFontScaling={false}
      {...props}
      onFocus={(event) => { setFocused(true); onFocus?.(event) }}
      onBlur={(event) => { setFocused(false); onBlur?.(event) }}
      className={cn(
        'min-w-0 shrink text-sm leading-5',
        outlined && 'px-2 py-1',
        clearBtn && 'flex-1',
        props.editable === false && 'opacity-50',
        className,
      )}
      style={[
        {
          fontFamily,
          color: theme['c-input-text'],
          fontSize: setSpText(size ?? theme['s-input-text'] ?? 14),
          backgroundColor: outlined ? theme['c-input-bg'] : undefined,
          borderRadius: outlined ? theme['r-input'] : undefined,
          borderColor: outlined ? (focused ? theme['c-input-focus-border'] : theme['c-input-border']) : undefined,
          borderWidth: outlined ? (focused ? theme['b-input-focus-border'] : theme['b-input-border']) : 0,
          paddingHorizontal: outlined ? theme['s-input-px'] : 0,
          height: outlined && !props.multiline ? theme['s-input'] : undefined,
        },
        style,
      ]}
    />
  )
  if (!clearBtn) return field
  return (
    <View className="min-w-0 grow shrink flex-row items-center">
      {field}
      {props.value ? (
        <Button variant="ghost" size="icon" className="size-10" accessibilityLabel={clearButtonLabel} onPress={clear}>
          <Icon name="eraser" rawSize={18} color={theme['c-icon']} />
        </Button>
      ) : null}
    </View>
  )
}
