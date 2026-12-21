import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'

export default function KeywordButton({ keyword, onSearch, onRemove }: {
  keyword: string
  onSearch: (keyword: string) => void
  onRemove?: (keyword: string) => void
}) {
  return (
    <Button
      variant="outline"
      size="compact"
      className="min-w-8 max-w-full px-2 py-0.5"
      hitSlop={3}
      accessibilityLabel={keyword}
      onPress={() => { onSearch(keyword) }}
      onLongPress={onRemove ? () => { onRemove(keyword) } : undefined}
    >
      <Text className="shrink" size={12}>{keyword}</Text>
    </Button>
  )
}
