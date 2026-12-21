import { forwardRef, useImperativeHandle, useMemo, useRef, useState, type ComponentRef } from 'react'
import { ScrollView } from 'react-native'
import songlistState, { type SortInfo, type Source } from '@/store/songlist/state'
import { useI18n } from '@/lang'
import { Button } from '@/components/ui/button'

export interface SortTabProps {
  onSortChange: (id: string) => void
}

export interface SortTabType {
  setSource: (source: Source, activeTab: SortInfo['id']) => void
}


export default forwardRef<SortTabType, SortTabProps>(({ onSortChange }, ref) => {
  const [sortList, setSortList] = useState<SortInfo[]>([])
  const [activeId, setActiveId] = useState<SortInfo['id']>('')
  const t = useI18n()
  const scrollViewRef = useRef<ComponentRef<typeof ScrollView>>(null)

  useImperativeHandle(ref, () => ({
    setSource(source, activeTab) {
      scrollViewRef.current?.scrollTo({ x: 0 })
      setSortList(songlistState.sortList[source]!)
      setActiveId(activeTab)
    },
  }))

  const sorts = useMemo(() => {
    return sortList.map(s => ({ label: t(`songlist_${s.tid}`), id: s.id }))
  }, [sortList, t])

  const handleSortChange = (id: string) => {
    onSortChange(id)
    setActiveId(id)
  }

  return (
    <ScrollView
      ref={scrollViewRef}
      overScrollMode="never"
      bounces={false}
      className="min-w-0 flex-1"
      contentContainerClassName="items-center gap-1"
      keyboardShouldPersistTaps={'always'}
      horizontal
    >
      {sorts.map(s => (
        <Button
          key={s.id}
          variant={activeId === s.id ? 'default' : 'ghost'}
          size="compact"
          role="tab"
          accessibilityState={{ selected: activeId === s.id }}
          onPress={() => { handleSortChange(s.id) }}
        >{s.label}</Button>
      ))}
    </ScrollView>
  )
})
