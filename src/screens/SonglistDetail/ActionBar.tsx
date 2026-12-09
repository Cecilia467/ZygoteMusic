import { memo } from 'react'
import { View } from 'react-native'
import { Button } from '@/components/ui/button'
import { ListText } from '@/components/OnlineList/ListPresentation'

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
      <Button style={styles.controlBtn} className="rounded-none px-2 shadow-none" onPress={handlePlayAll}><ListText size={12} numberOfLines={1}>{t('play_all')}</ListText></Button>
      <Button variant="outline" style={styles.controlBtn} className="rounded-none px-2 shadow-none" onPress={handleCollection}><ListText size={12} numberOfLines={1}>{t('collect_songlist')}</ListText></Button>
      <Button variant="ghost" style={styles.controlBtn} className="rounded-none px-2" onPress={back}><ListText size={12}>{t('back')}</ListText></Button>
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
