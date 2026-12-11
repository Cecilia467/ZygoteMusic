import { useLrcPlay } from '@/plugins/lyric'
import { useStatusText } from '@/store/player/hook'
import { Text } from '@/components/ui/text'

export default function Status({ autoUpdate }: { autoUpdate: boolean }) {
  const { text } = useLrcPlay(autoUpdate)
  const statusText = useStatusText()
  return <Text className="text-xs leading-4 text-muted-foreground" numberOfLines={1}>{text || statusText}</Text>
}
