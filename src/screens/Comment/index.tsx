import { memo, useEffect, useState, useCallback } from 'react'
import { View, StyleSheet } from 'react-native'
import Header from './components/Header'
import CommentHot from './CommentHot'
import CommentNew from './CommentNew'
import { toast } from '@/utils/tools'
import { ListEmpty } from '@/components/OnlineList/ListPresentation'
import { HeaderIconButton, HeaderTab, SecondaryHeader } from '@/components/common/SecondaryHeader'
import { useI18n } from '@/lang'
import { COMPONENT_IDS } from '@/config/constant'
import { setComponentId } from '@/core/common'
import PageContent from '@/components/PageContent'
import SwipeGestureView from '@/components/common/SwipeGestureView'
import { pop } from '@/navigation'
import playerState from '@/store/player/state'

type ActiveId = 'hot' | 'new'

const HeaderItem = ({ id, label, isActive, onPress }: {
  id: ActiveId
  label: string
  isActive: boolean
  onPress: (id: ActiveId) => void
}) => (
  <HeaderTab label={label} selected={isActive} onPress={() => { onPress(id) }} />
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
    <SwipeGestureView direction="right" onSwipe={() => { void pop(componentId) }}>
      <PageContent componentId={componentId}>
      {musicInfo && <>
        <Header musicInfo={musicInfo} />
        {musicInfo.source === 'local'
          ? <View className="flex-1 items-center justify-center">
            <ListEmpty label={t('comment_not support')} />
          </View>
          : <View className="flex-1">
            <SecondaryHeader>
              <View className="flex-1 flex-row" accessibilityRole="tablist">
                {tabs.map(({ id, label }) => <HeaderItem id={id} label={label} key={id} isActive={activeId === id} onPress={toggleTab} />)}
              </View>
              <HeaderIconButton icon="available_updates" label={t('list_refresh')} onPress={refreshComment} />
            </SecondaryHeader>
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
    </SwipeGestureView>
  )
})

const styles = StyleSheet.create({
  hidden: { opacity: 0 },
})
