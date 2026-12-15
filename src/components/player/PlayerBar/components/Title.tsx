import { Pressable } from 'react-native'
import { navigations } from '@/navigation'
import { usePlayerMusicInfo } from '@/store/player/hook'
import { useSettingValue } from '@/store/setting/hook'
import commonState from '@/store/common/state'
import playerState from '@/store/player/state'
import { Text } from '@/components/ui/text'
import { LIST_IDS } from '@/config/constant'
import { formatMusicName } from '@/utils/tools'
import { useI18n } from '@/lang'

export default function Title() {
  const musicInfo = usePlayerMusicInfo()
  const downloadFileName = useSettingValue('download.fileName')
  const t = useI18n()

  const handlePress = () => {
    navigations.pushPlayDetailScreen(commonState.componentIds.home!)
  }

  const handleLongPress = () => {
    const listId = playerState.playMusicInfo.listId
    if (!listId || listId == LIST_IDS.DOWNLOAD) return
    global.app_event.jumpListPosition()
  }

  const title = musicInfo.id && musicInfo.singer
    ? formatMusicName(downloadFileName, musicInfo.name, musicInfo.singer)
    : musicInfo.id ? musicInfo.name : ''
  const placeholder = !musicInfo.id

  return (
    <Pressable accessibilityRole="button" accessibilityLabel={title || t('player_no_music')} className="active:opacity-60" onLongPress={handleLongPress} onPress={handlePress}>
      <Text className={placeholder ? 'text-sm font-semibold leading-5 text-muted-foreground' : 'text-sm font-semibold leading-5 text-foreground'} numberOfLines={1}>{title || t('player_no_music')}</Text>
    </Pressable>
  )
}
