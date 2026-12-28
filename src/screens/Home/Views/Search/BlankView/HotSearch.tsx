import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { View } from 'react-native'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { type Source, type InitState } from '@/store/hotSearch/state'
import { getList } from '@/core/hotSearch'
import { Text } from '@/components/ui/text'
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
  const requestSeqRef = useRef(0)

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
      const seq = ++requestSeqRef.current
      // 切源/重新展示时先清空旧内容：新来源请求失败或较慢时不能继续展示上一个来源的热搜。
      setList([])
      void getList(source).then((list) => {
        if (isUnmountedRef.current || seq !== requestSeqRef.current) return
        setList(list)
      }).catch(() => {
        if (isUnmountedRef.current || seq !== requestSeqRef.current) return
        setList([])
      })
    },
  }), [])

  if (!list.length) return null
  return (
    <Card className="gap-1 py-1.5">
      <CardHeader className="px-2">
        <Text accessibilityRole="header" className="font-semibold" size={12}>{t('search_hot_search')}</Text>
      </CardHeader>
      <CardContent className="px-2">
        <View className="flex-row flex-wrap gap-1.5">
          {list.map(keyword => <KeywordButton keyword={keyword} key={keyword} onSearch={onSearch} />)}
        </View>
      </CardContent>
    </Card>
  )
})
