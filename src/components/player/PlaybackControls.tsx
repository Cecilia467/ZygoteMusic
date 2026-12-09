import { View } from 'react-native'
import { Icon } from '@/components/common/Icon'
import { Button } from '@/components/ui/button'
import { playNext, playPrev, togglePlay } from '@/core/player/player'
import { useI18n } from '@/lang'
import { useIsPlay } from '@/store/player/hook'
import { useTheme } from '@/store/theme/hook'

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
  const theme = useTheme()
  const secondarySize = compact || landscape ? 40 : 48
  const primarySize = compact ? 40 : landscape ? 48 : 56
  const secondaryStyle = { width: secondarySize, height: secondarySize }
  const primaryStyle = { width: primarySize, height: primarySize }

  return (
    <View className={compact ? 'flex-row items-center gap-1' : 'flex-row items-center justify-center gap-4'}>
      {showPrevious && (
        <Button variant="ghost" size="icon" className="rounded-none" style={secondaryStyle} accessibilityLabel={t('play_prev')} onPress={handlePrevious}>
          <Icon name="prevMusic" rawSize={compact ? 18 : 22} />
        </Button>
      )}
      <Button size="icon" className="rounded-none shadow-none" style={primaryStyle} accessibilityLabel={t(isPlaying ? 'pause' : 'play')} onPress={togglePlay}>
        <Icon name={isPlaying ? 'pause' : 'play'} rawSize={compact ? 18 : 24} color={theme['c-button-font-selected']} />
      </Button>
      <Button variant="ghost" size="icon" className="rounded-none" style={secondaryStyle} accessibilityLabel={t('play_next')} onPress={handleNext}>
        <Icon name="nextMusic" rawSize={compact ? 18 : 22} />
      </Button>
    </View>
  )
}
