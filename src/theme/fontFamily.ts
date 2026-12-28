import { Platform } from 'react-native'
import { useTheme } from '@/store/theme/hook'

/** Always use the platform's default sans-serif font. */
export const getFontFamily = (): string | undefined => Platform.OS == 'android' ? 'sans-serif' : 'System'

export const useFontFamily = (): string | undefined => {
  const family = useTheme()['f-body']
  if (!family || family === 'system') return getFontFamily()
  return family
}
