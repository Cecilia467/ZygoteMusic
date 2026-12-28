import { Button } from '@/components/ui/button'
import { navigations } from '@/navigation'
import { usePlayerMusicInfo } from '@/store/player/hook'
import { useSettingValue } from '@/store/setting/hook'
import commonState from '@/store/common/state'
import playerState from '@/store/player/state'
import { Text } from '@/components/ui/text'
import { LIST_IDS } from '@/config/constant'
import { formatMusicName } from '@/utils/tools'
import { useI18n } from '@/lang'
import { useTheme } from '@/store/theme/hook'

export default function Title({ isHome }: { isHome: boolean }) {
  const musicInfo = usePlayerMusicInfo()
  const downloadFileName = useSettingValue('download.fileName')
  const t = useI18n()
  const theme = useTheme()

  const handlePress = () => {
    navigations.pushPlayDetailScreen(commonState.componentIds.home!)
  }

  const handleLongPress = () => {
    if (!isHome) return
    const listId = playerState.playMusicInfo.listId
    if (!listId || listId == LIST_IDS.DOWNLOAD) return
    global.app_event.jumpListPosition()
  }

  const title = musicInfo.id && musicInfo.singer
    ? formatMusicName(downloadFileName, musicInfo.name, musicInfo.singer)
    : musicInfo.id ? musicInfo.name : ''
  const placeholder = !musicInfo.id

  return (
    <Button variant="plain" className="min-h-8 justify-center" accessibilityLabel={title || t('player_no_music')} onLongPress={handleLongPress} onPress={handlePress}>
      <Text size={theme['s-player-title']} color={placeholder ? theme['c-font-label'] : theme['c-font']} style={{ fontWeight: String(theme['w-title']) as any, lineHeight: theme['s-player-title'] + 6 }} numberOfLines={1}>{title || t('player_no_music')}</Text>
    </Button>
  )
}
