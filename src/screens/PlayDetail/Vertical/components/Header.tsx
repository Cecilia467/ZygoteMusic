import { memo, useRef } from 'react'
import { View } from 'react-native'
import { pop } from '@/navigation'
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
        <View className="flex-1" />
        <TimeoutExitBtn />
        <Btn icon="slider" label={t('play_detail_setting_title')} onPress={() => { popupRef.current?.show() }} />
      </View>
      <SettingPopup ref={popupRef} direction="vertical" />
    </View>
  )
})
