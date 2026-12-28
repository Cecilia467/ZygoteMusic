import { memo } from 'react'
import { View } from 'react-native'
import { Text } from '@/components/ui/text'
import { Separator } from '@/components/ui/separator'
import { NAV_SHEAR_NATIVE_IDS } from '@/config/constant'
import { usePlayerMusicInfo } from '@/store/player/hook'
import { useI18n } from '@/lang'
import MoreBtn from './components/MoreBtn'
import PlayInfo from '../../components/PlayInfo'
import PlaybackControls from '@/components/player/PlaybackControls'
import { useTheme } from '@/store/theme/hook'

export default memo(function Player() {
  const musicInfo = usePlayerMusicInfo()
  const t = useI18n()
  const theme = useTheme()

  return (
    <View className="shrink-0 px-6 pb-4" nativeID={NAV_SHEAR_NATIVE_IDS.playDetail_player}>
      <View className="gap-1 pb-3">
        <Text variant="h1" className={musicInfo.id ? 'text-left text-[32px] leading-10 tracking-tight text-foreground' : 'text-left text-[32px] leading-10 tracking-tight text-muted-foreground'} style={{ fontWeight: String(theme['w-header-title']) as any }} numberOfLines={1}>{musicInfo.name || t('player_no_music')}</Text>
        <Text className="text-sm tracking-wide text-muted-foreground" numberOfLines={1}>{musicInfo.singer}</Text>
      </View>
      <PlayInfo />
      <View className="py-4"><PlaybackControls /></View>
      <Separator />
      <MoreBtn />
    </View>
  )
})
