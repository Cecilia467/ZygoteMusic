import { memo, useRef } from 'react'
import { View } from 'react-native'
import { pop } from '@/navigation'
import { Text } from '@/components/ui/text'
import { useI18n } from '@/lang'
import { NAV_SHEAR_NATIVE_IDS } from '@/config/constant'
import commonState from '@/store/common/state'
import SettingPopup, { type SettingPopupType } from '../../components/SettingPopup'
import { useStatusbarHeight } from '@/store/common/hook'
import Btn from './Btn'
import TimeoutExitBtn from './TimeoutExitBtn'

export default memo(function Header() {
  const popupRef = useRef<SettingPopupType>(null)
  const statusBarHeight = useStatusbarHeight()
  const t = useI18n()

  return (
    <View style={{ paddingTop: statusBarHeight }} nativeID={NAV_SHEAR_NATIVE_IDS.playDetail_header}>
      <View className="flex-row items-center gap-1 px-3 pt-1">
        <Btn icon="chevron-left" label={t('back')} onPress={() => { void pop(commonState.componentIds.playDetail!) }} />
        <Text className="flex-1 pl-3 text-[10px] font-semibold tracking-[3px] text-[#a7a7a2]">LISTENING ROOM</Text>
        <TimeoutExitBtn />
        <Btn icon="slider" label={t('play_detail_setting_title')} onPress={() => { popupRef.current?.show() }} />
      </View>
      <SettingPopup ref={popupRef} direction="vertical" />
    </View>
  )
})
