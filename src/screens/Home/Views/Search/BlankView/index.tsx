import { Text } from '@/components/ui/text'
import { useI18n } from '@/lang'
import { useSettingValue } from '@/store/setting/hook'
import { forwardRef, useImperativeHandle, useRef, useState } from 'react'
import { ScrollView } from 'react-native'
import HistorySearch, { type HistorySearchType } from './HistorySearch'
import HotSearch, { type HotSearchType } from './HotSearch'

interface BlankViewProps { onSearch: (keyword: string) => void }
type Source = LX.OnlineSource | 'all'
export interface BlankViewType { show: (source: Source) => void }

export default forwardRef<BlankViewType, BlankViewProps>(({ onSearch }, ref) => {
  const [visible, setVisible] = useState(false)
  const hotSearchRef = useRef<HotSearchType>(null)
  const historySearchRef = useRef<HistorySearchType>(null)
  const isShowHotSearch = useSettingValue('search.isShowHotSearch')
  const isShowHistorySearch = useSettingValue('search.isShowHistorySearch')
  const t = useI18n()
  const handleShow = (source: Source) => {
    hotSearchRef.current?.show(source)
    historySearchRef.current?.show()
  }
  useImperativeHandle(ref, () => ({
    show(source) {
      if (visible) handleShow(source)
      else {
        setVisible(true)
        requestAnimationFrame(() => { handleShow(source) })
      }
    },
  }), [visible])

  if (!visible) return null
  return (
    <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 36, gap: 20 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
      <Text accessibilityRole="header" className="px-1 text-lg font-medium text-muted-foreground">{t('search__welcome')}</Text>
      {isShowHotSearch ? <HotSearch ref={hotSearchRef} onSearch={onSearch} /> : null}
      {isShowHistorySearch ? <HistorySearch ref={historySearchRef} onSearch={onSearch} /> : null}
    </ScrollView>
  )
})
