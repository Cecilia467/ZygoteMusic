import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { View } from 'react-native'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Text } from '@/components/ui/text'
import { Icon } from '@/components/ui/icon'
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
  // 与 list 同步更新的引用：事件处理器里同步读取最新列表，快速连点时不会用旧闭包/旧 index 误删
  const listRef = useRef<List>([])
  const isUnmountedRef = useRef(false)
  const t = useI18n()

  const applyList = useCallback((nextList: List) => {
    listRef.current = nextList
    setList(nextList)
  }, [])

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
        applyList(list)
      })
    },
  }), [applyList])

  const handleClear = () => {
    clearHistoryList()
    applyList([])
  }

  const handleRemove = useCallback((keyword: string) => {
    // 在事件处理器中计算 index，state updater 保持纯函数；找不到（例如连点第二次）时直接忽略
    const index = listRef.current.indexOf(keyword)
    if (index < 0) return
    applyList(listRef.current.filter(item => item !== keyword))
    removeHistoryWord(index)
  }, [applyList])

  if (!list.length) return null
  return (
    <Card className="gap-1 py-1.5">
      <CardHeader className="flex-row items-center justify-between px-2">
        <Text accessibilityRole="header" className="shrink font-semibold" size={12}>{t('search_history_search')}</Text>
        <Button variant="ghost" size="icon" className="h-11 w-11" hitSlop={6} accessibilityLabel={clearHistoryLabels[global.i18n.locale]} onPress={handleClear}>
          <Icon name="eraser" rawSize={16} />
        </Button>
      </CardHeader>
      <CardContent className="px-2">
        <View className="flex-row flex-wrap gap-1.5">
          {list.map(keyword => <KeywordButton keyword={keyword} key={keyword} onSearch={onSearch} onRemove={handleRemove} />)}
        </View>
      </CardContent>
    </Card>
  )
})
