import { memo } from 'react'
import { View } from 'react-native'

import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { updateSetting } from '@/core/common'
import { setDesktopLyricColor } from '@/core/desktopLyric'
import { useI18n } from '@/lang'
import { useSettingValue } from '@/store/setting/hook'
import SubTitle from '../../components/SubTitle'

const themes = [
  { color: '#ffffff', labels: { en_us: 'White', zh_cn: '白色', zh_tw: '白色' } },
  { color: '#000000', labels: { en_us: 'Black', zh_cn: '黑色', zh_tw: '黑色' } },
  { color: '#08e664', labels: { en_us: 'Green', zh_cn: '绿色', zh_tw: '綠色' } },
  { color: '#fffa12', labels: { en_us: 'Yellow', zh_cn: '黄色', zh_tw: '黃色' } },
  { color: '#019ce4', labels: { en_us: 'Blue', zh_cn: '蓝色', zh_tw: '藍色' } },
  { color: '#ff1222', labels: { en_us: 'Red', zh_cn: '红色', zh_tw: '紅色' } },
  { color: '#ef6976', labels: { en_us: 'Pink', zh_cn: '粉色', zh_tw: '粉色' } },
  { color: '#c851d4', labels: { en_us: 'Purple', zh_cn: '紫色', zh_tw: '紫色' } },
  { color: '#ffa600', labels: { en_us: 'Orange', zh_cn: '橙色', zh_tw: '橙色' } },
] as const

type LyricColor = typeof themes[number]['color']

export default memo(() => {
  const t = useI18n()
  const selectedColor = useSettingValue('desktopLyric.style.lyricPlayedColor')

  const selectColor = (color: LyricColor) => {
    const shadowColor = color === '#000000' ? '#ffffff' : 'rgba(0,0,0,0.6)'
    void setDesktopLyricColor(null, color, shadowColor).then(() => {
      updateSetting({ 'desktopLyric.style.lyricPlayedColor': color, 'desktopLyric.style.lyricShadowColor': shadowColor })
    })
  }

  return (
    <SubTitle title={t('setting_lyric_desktop_theme')}>
      <View className="flex-row flex-wrap gap-2">
        {themes.map(({ color, labels }) => {
          const selected = selectedColor === color
          return (
            <Button
              key={color}
              variant={selected ? 'default' : 'outline'}
              className="h-auto min-h-10 max-w-full rounded-none px-3 py-2 shadow-none"
              accessibilityState={{ selected }}
              onPress={() => { selectColor(color) }}
            >
              <Text>{labels[global.i18n.locale]}</Text>
            </Button>
          )
        })}
      </View>
    </SubTitle>
  )
})
