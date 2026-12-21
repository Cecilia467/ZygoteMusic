import { Animated, Pressable, StyleSheet } from 'react-native'
import { useTheme } from '@/store/theme/hook'

interface Props {
  opacity: number | Animated.Value | Animated.AnimatedInterpolation<number>
  drawer?: boolean
  onDismiss?: () => void
}

/** The only dimming layer. A modal host may handle outside presses itself. */
export function Backdrop({ opacity, drawer, onDismiss }: Props) {
  const theme = useTheme()
  const backgroundColor = theme[drawer ? 'c-drawer-overlay' : 'c-overlay']
  return (
    <Animated.View pointerEvents={onDismiss ? 'auto' : 'none'} style={[StyleSheet.absoluteFill, { backgroundColor, opacity }]}>
      {onDismiss && <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={onDismiss} />}
    </Animated.View>
  )
}
