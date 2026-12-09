import { Card, CardContent } from '@/components/ui/card'
import { Text } from '@/components/ui/text'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/common/Icon'
import { useI18n } from '@/lang'
import { useSettingValue } from '@/store/setting/hook'
import { setNavActiveId } from '@/core/common'
import { forwardRef, useImperativeHandle, useRef, useState } from 'react'
import { ScrollView, View } from 'react-native'
import HistorySearch, { type HistorySearchType } from './HistorySearch'
import HotSearch, { type HotSearchType } from './HotSearch'

interface BlankViewProps { onSearch: (keyword: string) => void }
type Source = LX.OnlineSource | 'all'
export interface BlankViewType { show: (source: Source) => void }

const copy = {
  zh_cn: { title: '下一首，\n留给喜欢的声音。', intro: '搜索歌曲、歌手或歌单，\n把想听的音乐带到这里。', library: '打开音乐库', charts: '看看排行榜', foot: '属于你的听音空间' },
  zh_tw: { title: '下一首，\n留給喜歡的聲音。', intro: '搜尋歌曲、歌手或歌單，\n把想聽的音樂帶到這裡。', library: '開啟音樂庫', charts: '看看排行榜', foot: '屬於你的聽音空間' },
  en_us: { title: 'Your next\nfavourite sound.', intro: 'Find a song, an artist or a playlist.\nMake this space your own.', library: 'Your library', charts: 'Explore charts', foot: 'A space for listening' },
}

export default forwardRef<BlankViewType, BlankViewProps>(({ onSearch }, ref) => {
  const [visible, setVisible] = useState(false)
  const hotSearchRef = useRef<HotSearchType>(null)
  const historySearchRef = useRef<HistorySearchType>(null)
  const isShowHotSearch = useSettingValue('search.isShowHotSearch')
  const isShowHistorySearch = useSettingValue('search.isShowHistorySearch')
  const t = useI18n()
  const labels = copy[global.i18n.locale] ?? copy.en_us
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
      <Card className="gap-0 border-0 bg-card py-0 shadow-none">
        <CardContent className="px-6 pb-7 pt-6">
          <View className="mb-8 flex-row items-center justify-between">
            <Text className="text-[9px] font-medium tracking-[3px] text-muted-foreground">DISCOVER / 01</Text>
            <Icon name="logo" size={20} />
          </View>
          <Text accessibilityRole="header" className="text-[31px] font-semibold leading-[42px] tracking-tight">{labels.title}</Text>
          <Text className="mt-4 text-sm leading-6 text-muted-foreground">{labels.intro}</Text>
          <View className="mb-5 mt-8 h-px bg-border" />
          <View className="flex-row flex-wrap gap-3">
            <Button variant="default" className="h-11 gap-3 px-4" accessibilityLabel={t('nav_love')} onPress={() => { setNavActiveId('nav_love') }}>
              <Text className="text-xs text-primary-foreground">{labels.library}</Text>
            </Button>
            <Button variant="ghost" className="h-11 gap-2 px-3" accessibilityLabel={t('nav_top')} onPress={() => { setNavActiveId('nav_top') }}>
              <Text className="text-xs text-muted-foreground">{labels.charts}</Text>
              <Icon name="chevron-right" size={14} />
            </Button>
          </View>
        </CardContent>
      </Card>
      {isShowHotSearch ? <HotSearch ref={hotSearchRef} onSearch={onSearch} /> : null}
      {isShowHistorySearch ? <HistorySearch ref={historySearchRef} onSearch={onSearch} /> : null}
      <View className="flex-row items-center gap-3 px-1 pt-3">
        <View className="h-px w-8 bg-border" />
        <Text className="text-[10px] tracking-[2px] text-muted-foreground">{labels.foot}</Text>
      </View>
    </ScrollView>
  )
})
