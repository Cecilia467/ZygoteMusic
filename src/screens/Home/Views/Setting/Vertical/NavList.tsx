import { ScrollView, StyleSheet } from 'react-native'

import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { useI18n } from '@/lang'
import { SETTING_SCREENS, type SettingScreenIds } from '../Main'

export default ({ onChangeId }: { onChangeId: (id: SettingScreenIds) => void }) => {
  const t = useI18n()

  return (
    <ScrollView
      horizontal
      keyboardShouldPersistTaps="always"
      style={styles.list}
      contentContainerStyle={styles.content}
    >
      {SETTING_SCREENS.map(id => (
        <Button key={id} variant="outline" className="rounded-none border-black/20 bg-white shadow-none dark:border-white/25 dark:bg-black" onPress={() => { onChangeId(id) }}>
          <Text className="text-black dark:text-white">{t(`setting_${id}`)}</Text>
        </Button>
      ))}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  list: { flexGrow: 0, flexShrink: 0 },
  content: { gap: 8, paddingHorizontal: 16, paddingVertical: 10 },
})
