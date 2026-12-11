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
      size={null}
      className="min-h-11 max-w-full rounded-none px-3 py-1 shadow-none"
      style={{ borderColor: theme['c-border-background'], backgroundColor: theme['c-content-background'] }}
      onPress={() => { onSearch(keyword) }}
      onLongPress={onRemove ? () => { onRemove(keyword) } : undefined}
    >
      <Text className="shrink" size={14} color={theme['c-font']}>{keyword}</Text>
    </Button>
  )
}
