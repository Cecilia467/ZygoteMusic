import { memo, useRef } from 'react'
import { View } from 'react-native'
import { Text } from '@/components/ui/text'
import { pop } from '@/navigation'
import { usePlayerMusicInfo } from '@/store/player/hook'
import { useI18n } from '@/lang'
import { NAV_SHEAR_NATIVE_IDS } from '@/config/constant'
import commonState from '@/store/common/state'
import CommentBtn from '../../components/CommentBtn'
import PlayerIconButton from '../../components/PlayerIconButton'
import SettingPopup, { type SettingPopupType } from '../../components/SettingPopup'
import DesktopLyricBtn from '../../components/DesktopLyricBtn'

export default memo(function Header() {
  const popupRef = useRef<SettingPopupType>(null)
  const musicInfo = usePlayerMusicInfo()
  const t = useI18n()

  return (
    <View nativeID={NAV_SHEAR_NATIVE_IDS.playDetail_header}>
      <View className="flex-row items-center px-2 py-1">
        <PlayerIconButton icon="chevron-left" label={t('back')} onPress={() => { void pop(commonState.componentIds.playDetail!) }} />
        <View className="min-w-0 flex-1 px-1">
          <Text variant="h1" className="text-left text-lg font-semibold leading-6 tracking-tight text-foreground" numberOfLines={1}>{musicInfo.name}</Text>
          <Text className="text-xs leading-4 text-muted-foreground" numberOfLines={1}>{musicInfo.singer}</Text>
        </View>
        <DesktopLyricBtn />
        <CommentBtn />
        <PlayerIconButton icon="slider" label={t('play_detail_setting_title')} onPress={() => { popupRef.current?.show() }} />
      </View>
      <SettingPopup ref={popupRef} position="left" direction="horizontal" />
    </View>
  )
})
