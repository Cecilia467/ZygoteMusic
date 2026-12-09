import { Button } from '@/components/ui/button'
import Text from '@/components/common/Text'
import { useTheme } from '@/store/theme/hook'

export default function KeywordButton({ keyword, onSearch, onRemove }: {
  keyword: string
  onSearch: (keyword: string) => void
  onRemove?: (keyword: string) => void
}) {
  const theme = useTheme()
  return (
    <Button
      variant="outline"
      className="h-auto min-h-12 max-w-full rounded-none px-3 shadow-none"
      style={{ borderColor: theme['c-border-background'], backgroundColor: theme['c-content-background'] }}
      onPress={() => { onSearch(keyword) }}
      onLongPress={onRemove ? () => { onRemove(keyword) } : undefined}
    >
      <Text style={{ flexShrink: 1 }} size={14} color={theme['c-font']}>{keyword}</Text>
    </Button>
  )
}
