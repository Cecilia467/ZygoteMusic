import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { View } from 'react-native'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import Text from '@/components/common/Text'
import { Icon } from '@/components/common/Icon'
import { useTheme } from '@/store/theme/hook'
import { useI18n } from '@/lang'
import { clearHistoryList, getSearchHistory, removeHistoryWord } from '@/core/search/search'
import { type List } from './HotSearch'
import KeywordButton from './KeywordButton'

const clearHistoryLabels = { zh_cn: '清除搜索历史', zh_tw: '清除搜尋歷史', en_us: 'Clear search history' }

interface HistorySearchProps {
  onSearch: (keyword: string) => void
  onContentChange?: (hasContent: boolean) => void
}
export interface HistorySearchType {
  show: () => void
}

export default forwardRef<HistorySearchType, HistorySearchProps>(({ onSearch, onContentChange }, ref) => {
  const [list, setList] = useState<List>([])
  const isUnmountedRef = useRef(false)
  const t = useI18n()
  const theme = useTheme()

  useEffect(() => {
    onContentChange?.(list.length > 0)
  }, [list.length, onContentChange])

  useEffect(() => {
    isUnmountedRef.current = false
    return () => {
      isUnmountedRef.current = true
    }
  }, [])

  useImperativeHandle(ref, () => ({
    show() {
      void getSearchHistory().then((list) => {
        if (isUnmountedRef.current) return
        setList(list)
      })
    },
  }), [])

  const handleClear = () => {
    clearHistoryList()
    setList([])
  }

  const handleRemove = useCallback((keyword: string) => {
    setList(list => {
      list = [...list]
      const index = list.indexOf(keyword)
      list.splice(index, 1)
      removeHistoryWord(index)
      return list
    })
  }, [])

  if (!list.length) return null
  return (
    <Card className="gap-1 rounded-none py-2 shadow-none" style={{ backgroundColor: theme['c-content-background'], borderColor: theme['c-border-background'] }}>
      <CardHeader className="flex-row items-center justify-between px-2">
        <Text accessibilityRole="header" className="shrink font-semibold" size={12}>{t('search_history_search')}</Text>
        <Button variant="ghost" size={null} className="size-11 rounded-none shadow-none" accessibilityLabel={clearHistoryLabels[global.i18n.locale]} onPress={handleClear}>
          <Icon name="eraser" color={theme['c-font']} rawSize={18} />
        </Button>
      </CardHeader>
      <CardContent className="px-2">
        <View className="flex-row flex-wrap gap-2">
          {list.map(keyword => <KeywordButton keyword={keyword} key={keyword} onSearch={onSearch} onRemove={handleRemove} />)}
        </View>
      </CardContent>
    </Card>
  )
})
