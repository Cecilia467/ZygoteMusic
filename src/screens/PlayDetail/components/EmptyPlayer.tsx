import { View } from 'react-native'
import { Icon } from '@/components/common/Icon'
import { Text } from '@/components/ui/text'
import { useI18n } from '@/lang'
import { useTheme } from '@/store/theme/hook'

/**
 * Placeholder shown when no song has been selected yet, so opening the player
 * page never results in an entirely blank screen.
 */
export default function EmptyPlayer({ compact = false }: { compact?: boolean }) {
  const t = useI18n()
  const theme = useTheme()
  return (
    <View className="min-w-0 flex-1 items-center justify-center gap-3 px-6">
      <View className="items-center justify-center border border-border/40 p-4">
        <Icon name="album" rawSize={compact ? 36 : 56} color={theme['c-font-label']} />
      </View>
      <Text className="text-center font-semibold text-muted-foreground">{t('player_no_music')}</Text>
      <Text className="text-center text-xs text-muted-foreground/70">{t('player_no_music_tip')}</Text>
    </View>
  )
}
