import { useCallback, useRef, forwardRef, useImperativeHandle, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Icon } from '@/components/common/Icon'
import { useTheme } from '@/store/theme/hook'
import { useI18n } from '@/lang'
import { useFontFamily } from '@/theme/fontFamily'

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
  const theme = useTheme()
  const fontFamily = useFontFamily()
  const [text, setText] = useState('')
  const inputRef = useRef<React.ElementRef<typeof Input>>(null)

  useImperativeHandle(ref, () => ({
    setText(text) { setText(text) },
    focus() { inputRef.current?.focus() },
    blur() { inputRef.current?.blur() },
  }))

  const handleChangeText = (text: string) => {
    setText(text)
    onChangeText(text.trim())
  }
  const handleClearText = useCallback(() => {
    setText('')
    onChangeText('')
    onSubmit('')
  }, [onChangeText, onSubmit])
  const handleSubmit = useCallback<NonNullable<React.ComponentProps<typeof Input>['onSubmitEditing']>>(({ nativeEvent: { text } }) => {
    onSubmit(text)
  }, [onSubmit])

  return (
    <>
      <Input
        ref={inputRef}
        accessibilityLabel={t('search__welcome')}
        placeholder={t('search__welcome')}
        placeholderTextColor={theme['c-font-label']}
        selectionColor={theme['c-primary-light-100-alpha-300']}
        multiline={false}
        autoCapitalize="none"
        autoComplete="off"
        value={text}
        onChangeText={handleChangeText}
        onBlur={onBlur}
        onSubmitEditing={handleSubmit}
        onTouchStart={onTouchStart}
        returnKeyType="search"
        className="h-10 min-w-0 flex-1 rounded-none border-0 bg-transparent px-2 text-base shadow-none"
        style={{ color: theme['c-font'], fontFamily }}
      />
      {text.length > 0 ? (
        <Button variant="ghost" size="icon" accessibilityLabel={clearSearchLabels[global.i18n.locale]} className="h-10 w-10 rounded-none shadow-none" onPress={handleClearText}>
          <Icon name="remove" color={theme['c-font-label']} size={16} />
        </Button>
      ) : null}
    </>
  )
})
