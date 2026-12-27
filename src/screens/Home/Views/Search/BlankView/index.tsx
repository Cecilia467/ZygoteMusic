import { forwardRef, useImperativeHandle, useRef, useState } from 'react'
import { ScrollView, View } from 'react-native'
import { useSettingValue } from '@/store/setting/hook'
import { useI18n } from '@/lang'
import { useTheme } from '@/store/theme/hook'
import { Icon } from '@/components/ui/icon'
import { Text } from '@/components/ui/text'
import HistorySearch, { type HistorySearchType } from './HistorySearch'
import HotSearch, { type HotSearchType } from './HotSearch'

interface BlankViewProps { onSearch: (keyword: string) => void }
type Source = LX.OnlineSource | 'all'
export interface BlankViewType { show: (source: Source) => void }

export default forwardRef<BlankViewType, BlankViewProps>(({ onSearch }, ref) => {
  const [visible, setVisible] = useState(false)
  const hotSearchRef = useRef<HotSearchType>(null)
  const historySearchRef = useRef<HistorySearchType>(null)
  const [hasHotSearch, setHasHotSearch] = useState(false)
  const [hasHistorySearch, setHasHistorySearch] = useState(false)
  const isShowHotSearch = useSettingValue('search.isShowHotSearch')
  const isShowHistorySearch = useSettingValue('search.isShowHistorySearch')
  const t = useI18n()
  const theme = useTheme()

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
  const showPlaceholder = !(isShowHotSearch && hasHotSearch) && !(isShowHistorySearch && hasHistorySearch)
  return (
    <ScrollView
      overScrollMode="never"
      bounces={false}
      contentContainerClassName="gap-1.5 px-3 py-1.5"
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      {isShowHotSearch ? <HotSearch ref={hotSearchRef} onSearch={onSearch} onContentChange={setHasHotSearch} /> : null}
      {isShowHistorySearch ? <HistorySearch ref={historySearchRef} onSearch={onSearch} onContentChange={setHasHistorySearch} /> : null}
      {showPlaceholder
        ? (
          <View className="items-center gap-1.5 py-6">
            <Icon name="search-2" rawSize={24} color={theme['c-font-label']} />
            <Text className="text-center" size={13} color={theme['c-font-label']}>{t('search_blank_hint')}</Text>
          </View>
          )
        : null}
    </ScrollView>
  )
})
