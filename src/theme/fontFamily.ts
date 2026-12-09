import { Platform } from 'react-native'
import { useSettingValue } from '@/store/setting/hook'

export type FontFamilySetting = 'serif' | 'sans' | 'system'

/**
 * 字体家族映射：
 * - serif：Android 系统会回退到 Noto Serif CJK（思源宋体），iOS 使用宋体；
 * - sans：Android 使用 Noto Sans CJK（思源黑体），iOS 使用苹方；
 * - system：不指定字体，跟随系统默认。
 */
export const getFontFamily = (value: FontFamilySetting): string | undefined => {
  switch (value) {
    case 'sans':
      return Platform.OS == 'android' ? 'sans-serif' : 'PingFang SC'
    case 'system':
      return Platform.OS == 'android' ? undefined : 'System'
    case 'serif':
    default:
      return Platform.OS == 'android' ? 'serif' : 'Songti SC'
  }
}

export const useFontFamily = (): string | undefined => {
  const value = useSettingValue('theme.fontFamily')
  return getFontFamily(value)
}
