import { useCallback, useRef, forwardRef, useImperativeHandle, useState } from 'react'
import { Input, type InputType, type InputProps } from '@/components/ui/input'
import { useI18n } from '@/lang'

const clearSearchLabels = { zh_cn: '清除搜索', zh_tw: '清除搜尋', en_us: 'Clear search' }

export interface SearchInputProps {
  onChangeText: (text: string) => void
  onSubmit: (text: string) => void
  onBlur: () => void
  onTouchStart: () => void
}
export interface SearchInputType {
  setText: (text: string) => void
  focus: () => void
  blur: () => void
}

export default forwardRef<SearchInputType, SearchInputProps>(({ onChangeText, onSubmit, onBlur, onTouchStart }, ref) => {
  const t = useI18n()
  const [text, setText] = useState('')
  const inputRef = useRef<InputType>(null)

  useImperativeHandle(ref, () => ({
    setText(text) { setText(text) },
    focus() { inputRef.current?.focus() },
    blur() { inputRef.current?.blur() },
  }))

  const handleChangeText = (text: string) => {
    setText(text)
    onChangeText(text.trim())
  }
  const handleSubmit = useCallback<NonNullable<InputProps['onSubmitEditing']>>(({ nativeEvent: { text } }) => {
    onSubmit(text.trim())
  }, [onSubmit])

  return (
    <Input
      ref={inputRef}
      variant="inline"
      size={16}
      accessibilityLabel={t('search__welcome')}
      placeholder={t('search__welcome')}
      value={text}
      onChangeText={handleChangeText}
      onBlur={onBlur}
      onSubmitEditing={handleSubmit}
      onTouchStart={onTouchStart}
      returnKeyType="search"
      clearBtn
      clearButtonLabel={clearSearchLabels[global.i18n.locale]}
      onClearText={() => { onSubmit('') }}
    />
  )
})
