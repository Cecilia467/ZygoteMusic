import { memo, useState } from 'react'
import { View } from 'react-native'

import SubTitle from '../../components/SubTitle'
import { Slider } from '@/components/ui/slider'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import defaultSetting from '@/config/defaultSetting'
import { updateSetting } from '@/core/common'
import { useI18n } from '@/lang'
import { useSettingValue } from '@/store/setting/hook'

export default memo(() => {
  const t = useI18n()
  const top = useSettingValue('common.safeAreaTop')
  const bottom = useSettingValue('common.safeAreaBottom')
  const [topPreview, setTopPreview] = useState<number | null>(null)
  const [bottomPreview, setBottomPreview] = useState<number | null>(null)

  const reset = () => {
    setTopPreview(null)
    setBottomPreview(null)
    updateSetting({
      'common.safeAreaTop': defaultSetting['common.safeAreaTop'],
      'common.safeAreaBottom': defaultSetting['common.safeAreaBottom'],
    })
  }

  return (
    <SubTitle title={t('setting_basic_safe_area')}>
      <Text variant="muted" className="mb-3">{t('setting_basic_safe_area_tip')}</Text>
      <View className="mb-2">
        <Text className="text-sm">{t('setting_basic_safe_area_top', { value: topPreview ?? top })}</Text>
        <View className="flex-row items-center pt-2">
          <Slider
            style={{ maxWidth: 300 }}
            accessibilityLabel={t('setting_basic_safe_area_top', { value: topPreview ?? top })}
            minimumValue={0}
            maximumValue={64}
            step={1}
            value={top}
            onSlidingStart={() => { setTopPreview(top) }}
            onValueChange={setTopPreview}
            onSlidingComplete={value => {
              updateSetting({ 'common.safeAreaTop': value })
              setTopPreview(null)
            }}
          />
        </View>
      </View>
      <View className="mb-3">
        <Text className="text-sm">{t('setting_basic_safe_area_bottom', { value: bottomPreview ?? bottom })}</Text>
        <View className="flex-row items-center pt-2">
          <Slider
            style={{ maxWidth: 300 }}
            accessibilityLabel={t('setting_basic_safe_area_bottom', { value: bottomPreview ?? bottom })}
            minimumValue={0}
            maximumValue={64}
            step={1}
            value={bottom}
            onSlidingStart={() => { setBottomPreview(bottom) }}
            onValueChange={setBottomPreview}
            onSlidingComplete={value => {
              updateSetting({ 'common.safeAreaBottom': value })
              setBottomPreview(null)
            }}
          />
        </View>
      </View>
      <Button variant="outline" size="auto" className="self-start" onPress={reset}>
        {t('play_detail_setting_playback_rate_reset')}
      </Button>
    </SubTitle>
  )
})
