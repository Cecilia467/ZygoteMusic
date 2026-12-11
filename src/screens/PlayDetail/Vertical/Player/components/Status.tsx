import { useStatusText } from '@/store/player/hook'
import { Text } from '@/components/ui/text'

export default function Status() {
  const statusText = useStatusText()
  return <Text className="text-center text-xs text-muted-foreground" numberOfLines={1}>{statusText}</Text>
}
