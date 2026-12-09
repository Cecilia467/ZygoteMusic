import { memo, useState, useEffect, useRef } from 'react'
import { Keyboard, View, type TextInputProps } from 'react-native'

import { Input } from '@/components/ui/input'
import { Text } from '@/components/ui/text'

export interface InputItemProps extends TextInputProps {
  value: string
  label: string
  onChanged: (text: string, callback: (value: string) => void) => void
}

export default memo(({ value, label, onChanged, ...props }: InputItemProps) => {
  const [text, setText] = useState(value)
  const textRef = useRef(value)
  const isMountRef = useRef(false)
  const isFocusedRef = useRef(false)
  const saveValue = () => {
    onChanged?.(text, (value: string) => {
      if (!isMountRef.current) return
      const newValue = String(value)
      setText(newValue)
      textRef.current = newValue
    })
  }
  useEffect(() => {
    isMountRef.current = true
    return () => {
      isMountRef.current = false
    }
  }, [])
  useEffect(() => {
    const handleKeyboardDidHide = () => {
      if (!isFocusedRef.current) return
      onChanged?.(textRef.current, value => {
        if (!isMountRef.current) return
        const newValue = String(value)
        setText(newValue)
        textRef.current = newValue
      })
    }
    const keyboardDidHide = Keyboard.addListener('keyboardDidHide', handleKeyboardDidHide)
    return () => { keyboardDidHide.remove() }
  }, [onChanged])
  useEffect(() => {
    if (value != text) {
      const newValue = String(value)
      setText(newValue)
      textRef.current = newValue
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])
  const handleSetSelectMode = (nextText: string) => {
    setText(nextText)
    textRef.current = nextText
  }
  return (
    <View className="border-b border-black/10 py-2.5 dark:border-white/15">
      <Text className="mb-2 text-sm text-black dark:text-white">{label}</Text>
      <Input
        accessibilityLabel={label}
        autoCapitalize="none"
        autoComplete="off"
        className="max-w-[300px] rounded-none border-black/20 bg-white text-black shadow-none dark:border-white/25 dark:bg-black dark:text-white"
        value={text}
        onChangeText={handleSetSelectMode}
        {...props}
        onFocus={(event) => {
          isFocusedRef.current = true
          props.onFocus?.(event)
        }}
        onBlur={() => {
          isFocusedRef.current = false
          saveValue()
        }}
      />
    </View>
  )
})
