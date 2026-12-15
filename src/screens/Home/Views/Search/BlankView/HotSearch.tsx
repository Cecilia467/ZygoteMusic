import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { View } from 'react-native'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { type Source, type InitState } from '@/store/hotSearch/state'
import { getList } from '@/core/hotSearch'
import Text from '@/components/common/Text'
import { useTheme } from '@/store/theme/hook'
import { useI18n } from '@/lang'
import KeywordButton from './KeywordButton'

interface ListProps {
  onSearch: (keyword: string) => void
  onContentChange?: (hasContent: boolean) => void
}
export interface HotSearchType {
  show: (source: Source) => void
}
export type List = NonNullable<InitState['sourceList'][keyof InitState['sourceList']]>

export default forwardRef<HotSearchType, ListProps>(({ onSearch, onContentChange }, ref) => {
  const [list, setList] = useState<List>([])
  const t = useI18n()
  const theme = useTheme()

  const isUnmountedRef = useRef(false)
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
    show(source) {
      void getList(source).then((list) => {
        if (isUnmountedRef.current) return
        setList(list)
      })
    },
  }), [])

  if (!list.length) return null
  return (
    <Card className="gap-1.5 rounded-none py-2 shadow-none" style={{ backgroundColor: theme['c-content-background'], borderColor: theme['c-border-background'] }}>
      <CardHeader className="px-2">
        <Text accessibilityRole="header" className="font-semibold" size={12}>{t('search_hot_search')}</Text>
      </CardHeader>
      <CardContent className="px-2">
        <View className="flex-row flex-wrap gap-2">
          {list.map(keyword => <KeywordButton keyword={keyword} key={keyword} onSearch={onSearch} />)}
        </View>
      </CardContent>
    </Card>
  )
})
