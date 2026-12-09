import { Platform } from 'react-native'

/** Always use the platform's default sans-serif font. */
export const getFontFamily = (): string | undefined => Platform.OS == 'android' ? 'sans-serif' : 'System'

export const useFontFamily = (): string | undefined => getFontFamily()
