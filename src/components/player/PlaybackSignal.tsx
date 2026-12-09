import { useEffect, useRef } from 'react'
import { Animated, Easing, View } from 'react-native'
import { useIsPlay } from '@/store/player/hook'
import usePlayerMotion from './usePlayerMotion'

export default function PlaybackSignal({ compact = false }: { compact?: boolean }) {
  const isPlaying = useIsPlay()
  const motion = usePlayerMotion()
  const phase = useRef(new Animated.Value(0)).current

  useEffect(() => {
    if (!motion || !isPlaying) {
      phase.setValue(0)
      return
    }
    const animation = Animated.loop(Animated.sequence([
      Animated.timing(phase, { toValue: 1, duration: 720, easing: Easing.inOut((value) => Easing.sin(value)), useNativeDriver: true }),
      Animated.timing(phase, { toValue: 0, duration: 720, easing: Easing.inOut((value) => Easing.sin(value)), useNativeDriver: true }),
    ]))
    animation.start()
    return () => { animation.stop() }
  }, [motion, isPlaying, phase])

  return (
    <View className="flex-row items-center gap-1" style={{ height: compact ? 14 : 22 }} accessible={false} importantForAccessibility="no-hide-descendants" pointerEvents="none">
      {[0.45, 0.9, 0.65, 1, 0.5].map((height, index) => (
        <Animated.View key={index} style={{
          width: compact ? 2 : 3,
          height: (compact ? 14 : 22) * height,
          backgroundColor: '#e8e8e5',
          opacity: isPlaying ? 1 : 0.35,
          transform: [{ scaleY: phase.interpolate({ inputRange: [0, 1], outputRange: index % 2 ? [1, 0.4] : [0.4, 1] }) }],
        }} />
      ))}
    </View>
  )
}
