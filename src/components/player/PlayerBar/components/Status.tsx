import { useLrcPlay } from '@/plugins/lyric'
import { useIsPlay, useStatusText } from '@/store/player/hook'
import { Text } from '@/components/ui/text'

export default function Status({ autoUpdate }: { autoUpdate: boolean }) {
  const { text } = useLrcPlay(autoUpdate)
  const statusText = useStatusText()
  const isPlay = useIsPlay()

  return <Text className="text-xs leading-4 text-[#a7a7a2]" numberOfLines={1}>{isPlay ? text : statusText}</Text>
}
