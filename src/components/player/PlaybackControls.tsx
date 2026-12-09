import { useRef } from 'react'
import { Animated, View } from 'react-native'
import { Icon } from '@/components/common/Icon'
import { Button } from '@/components/ui/button'
import { playNext, playPrev, togglePlay } from '@/core/player/player'
import { useI18n } from '@/lang'
import { useIsPlay } from '@/store/player/hook'
import usePlayerMotion from './usePlayerMotion'

interface Props {
  compact?: boolean
  showPrevious?: boolean
  landscape?: boolean
}

const handlePrevious = () => { void playPrev() }
const handleNext = () => { void playNext() }

export default function PlaybackControls({ compact = false, showPrevious = true, landscape = false }: Props) {
  const t = useI18n()
  const isPlaying = useIsPlay()
  const motion = usePlayerMotion()
  const scale = useRef(new Animated.Value(1)).current
  const secondarySize = compact ? 44 : landscape ? 48 : 56
  const primaryHeight = compact ? 44 : landscape ? 48 : 64
  const secondaryStyle = { width: secondarySize, height: secondarySize }
  const animatePress = (pressed: boolean) => {
    scale.stopAnimation()
    if (!motion) {
      scale.setValue(1)
      return
    }
    Animated.spring(scale, { toValue: pressed ? 0.94 : 1, speed: 30, bounciness: 0, useNativeDriver: true }).start()
  }

  return (
    <View className={compact ? 'flex-row items-center gap-1' : 'flex-row items-center justify-center gap-4'}>
      {showPrevious && (
        <Button variant="ghost" size="icon" className="rounded-none border border-[#393939] active:bg-[#333333]" style={secondaryStyle} accessibilityLabel={t('play_prev')} onPress={handlePrevious}>
          <Icon name="prevMusic" rawSize={compact ? 18 : 22} color="#eeeeeb" />
        </Button>
      )}
      <Animated.View style={{ transform: [{ scale }] }}>
        <Button size="icon" className="rounded-none bg-[#eeeeeb] shadow-none active:bg-[#c9c9c5]" style={{ width: compact ? 44 : landscape ? 88 : 112, height: primaryHeight }} accessibilityLabel={t(isPlaying ? 'pause' : 'play')} onPress={togglePlay} onPressIn={() => { animatePress(true) }} onPressOut={() => { animatePress(false) }}>
          <Icon name={isPlaying ? 'pause' : 'play'} rawSize={compact ? 19 : 27} color="#181818" />
        </Button>
      </Animated.View>
      <Button variant="ghost" size="icon" className="rounded-none border border-[#393939] active:bg-[#333333]" style={secondaryStyle} accessibilityLabel={t('play_next')} onPress={handleNext}>
        <Icon name="nextMusic" rawSize={compact ? 18 : 22} color="#eeeeeb" />
      </Button>
    </View>
  )
}
