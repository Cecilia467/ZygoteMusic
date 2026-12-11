import { Pressable } from 'react-native'
import { navigations } from '@/navigation'
import { usePlayerMusicInfo } from '@/store/player/hook'
import { useSettingValue } from '@/store/setting/hook'
import commonState from '@/store/common/state'
import playerState from '@/store/player/state'
import { Text } from '@/components/ui/text'
import { LIST_IDS } from '@/config/constant'
import { formatMusicName } from '@/utils/tools'

export default function Title() {
  const musicInfo = usePlayerMusicInfo()
  const downloadFileName = useSettingValue('download.fileName')

  const handlePress = () => {
    if (!musicInfo.id) return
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

  return (
    <Pressable accessibilityRole="button" accessibilityLabel={title || musicInfo.name} className="active:opacity-60" onLongPress={handleLongPress} onPress={handlePress}>
      <Text className="text-sm font-semibold leading-5 text-foreground" numberOfLines={1}>{title}</Text>
    </Pressable>
  )
}
