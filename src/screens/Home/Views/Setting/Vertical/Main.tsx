import { useRef } from 'react'
import { ScrollView, StyleSheet, View, type ScrollViewInstance } from 'react-native'

import { Separator } from '@/components/ui/separator'
import { useBgPic } from '@/store/common/hook'
import NavList from './NavList'
import { SettingSection, SETTING_SCREENS, type SettingScreenIds } from '../Main'

export default () => {
  const bgPic = useBgPic()
  const scrollRef = useRef<ScrollViewInstance>(null)
  const sectionOffsets = useRef<Partial<Record<SettingScreenIds, number>>>({})

  const scrollToSection = (id: SettingScreenIds) => {
    const y = sectionOffsets.current[id]
    if (y != null) scrollRef.current?.scrollTo({ y, animated: true })
  }

  return (
    <View className={bgPic ? 'flex-1' : 'flex-1 bg-white dark:bg-black'}>
      <NavList onChangeId={scrollToSection} />
      <Separator className="bg-black/15 dark:bg-white/20" />
      <ScrollView
        ref={scrollRef}
        keyboardShouldPersistTaps="always"
        contentContainerStyle={styles.content}
      >
        {SETTING_SCREENS.map(id => (
          <View key={id} onLayout={({ nativeEvent }) => { sectionOffsets.current[id] = nativeEvent.layout.y }}>
            <SettingSection id={id} />
          </View>
        ))}
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, paddingTop: 14 },
})
