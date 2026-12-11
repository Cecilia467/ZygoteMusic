import { memo, useEffect, useState, useCallback } from 'react'
import { View, TouchableOpacity, StyleSheet } from 'react-native'
import Header from './components/Header'
import CommentHot from './CommentHot'
import CommentNew from './CommentNew'
import { toast } from '@/utils/tools'
import { ListEmpty, ListIcon, ListText } from '@/components/OnlineList/ListPresentation'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/lang'
import { COMPONENT_IDS } from '@/config/constant'
import { setComponentId } from '@/core/common'
import PageContent from '@/components/PageContent'
import playerState from '@/store/player/state'
import { scaleSizeH } from '@/utils/pixelRatio'

type ActiveId = 'hot' | 'new'

const BAR_HEIGHT = scaleSizeH(34)

const HeaderItem = ({ id, label, isActive, onPress }: {
  id: ActiveId
  label: string
  isActive: boolean
  onPress: (id: ActiveId) => void
}) => (
  <TouchableOpacity
    className={isActive ? 'h-full items-center justify-center border-b-2 border-foreground px-2' : 'h-full items-center justify-center border-b-2 border-transparent px-2'}
    accessibilityRole="tab"
    accessibilityState={{ selected: isActive }}
    onPress={() => { onPress(id) }}
  >
    <ListText className={isActive ? 'font-semibold' : 'text-muted-foreground'} size={14}>{label}</ListText>
  </TouchableOpacity>
)

const getMusicInfo = (musicInfo: LX.Player.PlayMusic | null) => {
  if (!musicInfo) return null
  return 'progress' in musicInfo ? musicInfo.metadata.musicInfo : musicInfo
}

export default memo(({ componentId }: { componentId: string }) => {
  const [activeId, setActiveId] = useState<ActiveId>('hot')
  const [newTabOpened, setNewTabOpened] = useState(false)
  const [musicInfo, setMusicInfo] = useState<LX.Music.MusicInfo | null>(getMusicInfo(playerState.playMusicInfo.musicInfo))
  const t = useI18n()
  const [total, setTotal] = useState({ hot: 0, new: 0 })
  const isHot = activeId === 'hot'

  useEffect(() => {
    setComponentId(COMPONENT_IDS.comment, componentId)
  }, [componentId])

  const tabs = [
    { id: 'hot', label: t('comment_tab_hot', { total: total.hot ? `(${total.hot})` : '' }) },
    { id: 'new', label: t('comment_tab_new', { total: total.new ? `(${total.new})` : '' }) },
  ] as const

  const toggleTab = (id: ActiveId) => {
    if (id === 'new') setNewTabOpened(true)
    setActiveId(id)
  }

  const refreshComment = () => {
    if (!playerState.playMusicInfo.musicInfo) return
    let playerMusicInfo = playerState.playMusicInfo.musicInfo
    if ('progress' in playerMusicInfo) playerMusicInfo = playerMusicInfo.metadata.musicInfo

    if (musicInfo && musicInfo.id == playerMusicInfo.id) {
      toast(t('comment_refresh', { name: musicInfo.name }))
      return
    }
    setMusicInfo(playerMusicInfo)
  }

  const setHotTotal = useCallback((total: number) => {
    setTotal(totalInfo => ({ ...totalInfo, hot: total }))
  }, [])
  const setNewTotal = useCallback((total: number) => {
    setTotal(totalInfo => ({ ...totalInfo, new: total }))
  }, [])

  return (
    <PageContent>
      {musicInfo && <>
        <Header musicInfo={musicInfo} />
        {musicInfo.source === 'local'
          ? <View className="flex-1 items-center justify-center">
            <ListEmpty label={t('comment_not support')} />
          </View>
          : <View className="flex-1">
            <View className="flex-row border-b border-border bg-background pr-2.5" style={{ height: BAR_HEIGHT }}>
              <View className="flex-1 flex-row pl-2" accessibilityRole="tablist">
                {tabs.map(({ id, label }) => <HeaderItem id={id} label={label} key={id} isActive={activeId === id} onPress={toggleTab} />)}
              </View>
              <Button variant="ghost" size="icon" className="h-full w-9 border-l border-border" accessibilityLabel={t('comment_title', { name: '', singer: '' })} onPress={refreshComment}>
                <ListIcon name="available_updates" size={16} />
              </Button>
            </View>
            <View className="flex-1 overflow-hidden">
              <View
                style={[StyleSheet.absoluteFill, !isHot && styles.hidden]}
                pointerEvents={isHot ? 'auto' : 'none'}
                accessibilityElementsHidden={!isHot}
                importantForAccessibility={isHot ? 'auto' : 'no-hide-descendants'}
              >
                <CommentHot musicInfo={musicInfo} onUpdateTotal={setHotTotal} />
              </View>
              {newTabOpened && <View
                style={[StyleSheet.absoluteFill, isHot && styles.hidden]}
                pointerEvents={isHot ? 'none' : 'auto'}
                accessibilityElementsHidden={isHot}
                importantForAccessibility={isHot ? 'no-hide-descendants' : 'auto'}
              >
                <CommentNew musicInfo={musicInfo} onUpdateTotal={setNewTotal} />
              </View>}
            </View>
          </View>}
      </>}
    </PageContent>
  )
})

const styles = StyleSheet.create({
  hidden: { opacity: 0 },
})
