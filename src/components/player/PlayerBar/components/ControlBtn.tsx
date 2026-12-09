import PlaybackControls from '@/components/player/PlaybackControls'
import { useHorizontalMode } from '@/utils/hooks'

export default function ControlBtn() {
  const isHorizontalMode = useHorizontalMode()
  return <PlaybackControls compact showPrevious={isHorizontalMode} />
}
