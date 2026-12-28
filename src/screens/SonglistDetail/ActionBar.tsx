import { memo } from 'react'
import { View } from 'react-native'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'

import { createStyle } from '@/utils/tools'
import { handleCollect, handlePlay } from './listAction'
import songlistState from '@/store/songlist/state'
import { useI18n } from '@/lang'
import { useListInfo } from './state'

export default memo(() => {
  const t = useI18n()
  const info = useListInfo()

  const handlePlayAll = () => {
    // 列表尚未加载/加载失败时列表为空，点击无意义；只要已有歌曲就允许播放全部。
    if (!songlistState.listDetailInfo.list.length) return
    void handlePlay(info.id, info.source)
  }

  const handleCollection = () => {
    const name = songlistState.listDetailInfo.info.name ? songlistState.listDetailInfo.info.name : info.name
    if (!name) return
    void handleCollect(info.id, info.source, name)
  }

  return (
    <View style={styles.container}>
      <Button style={styles.controlBtn} className="px-2" onPress={handlePlayAll}><Text size={12} numberOfLines={1}>{t('play_all')}</Text></Button>
      <Button variant="outline" style={styles.controlBtn} className="px-2" onPress={handleCollection}><Text size={12} numberOfLines={1}>{t('collect_songlist')}</Text></Button>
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
