import { memo } from 'react'
import { View } from 'react-native'
import ButtonPrimary from '@/components/common/ButtonPrimary'

import { createStyle } from '@/utils/tools'
import { pop } from '@/navigation'
import commonState from '@/store/common/state'
import { handleCollect, handlePlay } from './listAction'
import songlistState from '@/store/songlist/state'
import { useI18n } from '@/lang'
import { useListInfo } from './state'

export default memo(() => {
  const t = useI18n()
  const info = useListInfo()

  const back = () => {
    void pop(commonState.componentIds.songlistDetail!)
  }

  const handlePlayAll = () => {
    if (!songlistState.listDetailInfo.info.name) return
    void handlePlay(info.id, info.source, songlistState.listDetailInfo.list)
  }

  const handleCollection = () => {
    if (!songlistState.listDetailInfo.info.name) return
    void handleCollect(info.id, info.source, songlistState.listDetailInfo.info.name || info.name)
  }

  return (
    <View style={styles.container}>
      <ButtonPrimary variant="primary" style={styles.controlBtn} onPress={handlePlayAll}>{t('play_all')}</ButtonPrimary>
      <ButtonPrimary variant="outline" style={styles.controlBtn} onPress={handleCollection}>{t('collect_songlist')}</ButtonPrimary>
      <ButtonPrimary variant="ghost" style={styles.controlBtn} onPress={back}>{t('back')}</ButtonPrimary>
    </View>
  )
})

const styles = createStyle({
  container: {
    flexDirection: 'row',
    width: '100%',
    flexGrow: 0,
    flexShrink: 0,
    paddingHorizontal: 8,
    paddingBottom: 8,
    gap: 8,
  },
  controlBtn: {
    flexGrow: 1,
    flexShrink: 1,
    marginRight: 0,
  },
})
