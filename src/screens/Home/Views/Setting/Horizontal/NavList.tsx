import { useState } from 'react'
import { ScrollView, StyleSheet } from 'react-native'

import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { useI18n } from '@/lang'
import { SETTING_SCREENS, type SettingScreenIds } from '../Main'

export default ({ onChangeId }: { onChangeId: (id: SettingScreenIds) => void }) => {
  const [activeId, setActiveId] = useState(() => SETTING_SCREENS.find(id => id === global.lx.settingActiveId) ?? 'basic')
  const t = useI18n()

  const handleChangeId = (id: SettingScreenIds) => {
    onChangeId(id)
    setActiveId(id)
    global.lx.settingActiveId = id
  }

  return (
    <ScrollView keyboardShouldPersistTaps="always" contentContainerStyle={styles.content}>
      {SETTING_SCREENS.map(id => {
        const active = activeId === id
        return (
          <Button
            key={id}
            variant={active ? 'default' : 'ghost'}
            accessibilityState={{ selected: active }}
            className={active
              ? 'h-auto min-h-10 justify-start rounded-none bg-secondary px-3 shadow-none'
              : 'h-auto min-h-10 justify-start rounded-none px-3 shadow-none active:bg-accent'}
            onPress={() => { handleChangeId(id) }}
          >
            <Text className="shrink text-foreground">
              {t(`setting_${id}`)}
            </Text>
          </Button>
        )
      })}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  content: { gap: 4, padding: 8 },
})
